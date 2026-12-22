// Package bootstrap builds the console from its configuration: the API (/bff, /api and the SPA) and the worker
// that sweeps old sessions, in one binary (ADR 24, section 1).
package bootstrap

import (
	"context"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2/adapters/humago"
	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/clock"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-keys/go/keys"
	"github.com/kumi-blocks/libs/kumi-keys/go/keys/localkey"
	"github.com/kumi-blocks/libs/kumi-keys/go/keys/vaulttransit"
	"github.com/kumi-blocks/libs/kumi-runtime/go/app"
	"github.com/kumi-blocks/libs/kumi-runtime/go/config"
	"github.com/kumi-blocks/libs/kumi-store/go/postgres"

	"github.com/kumi-blocks/mado/contracts"
	"github.com/kumi-blocks/mado/internal/console/adapters/contract"
	"github.com/kumi-blocks/mado/internal/console/adapters/kagi"
	"github.com/kumi-blocks/mado/internal/console/adapters/openapi"
	sessionspg "github.com/kumi-blocks/mado/internal/console/adapters/postgres"
	"github.com/kumi-blocks/mado/internal/console/adapters/upstream"
	"github.com/kumi-blocks/mado/internal/console/command"
	"github.com/kumi-blocks/mado/internal/console/domain"
	"github.com/kumi-blocks/mado/internal/console/httpapi"
	"github.com/kumi-blocks/mado/internal/console/proxy"
	"github.com/kumi-blocks/mado/internal/console/query"
	"github.com/kumi-blocks/mado/internal/platform/httpkit"
	"github.com/kumi-blocks/mado/internal/platform/pgtx"
	"github.com/kumi-blocks/mado/internal/platform/webui"
)

const serviceName = "platform-mado"

func Run(ctx context.Context, version string) error {
	a, err := app.New(ctx, app.Options{ServiceName: serviceName, Version: version})
	if err != nil {
		return err
	}
	cfg, err := config.Load[Config]()
	if err != nil {
		return err
	}
	pool, err := postgres.NewPool(ctx, cfg.Database)
	if err != nil {
		return err
	}
	defer pool.Close()
	a.AddReadinessCheck("postgres", postgres.NewReadinessCheck(pool))
	keysCfg, err := keys.ConfigFromEnv()
	if err != nil {
		return err
	}
	k, err := keys.Open(ctx, keysCfg, localkey.Factory{}, vaulttransit.Factory{})
	if err != nil {
		return err
	}
	store := sessionspg.NewStore(pgtx.New(pool), k.Cipher())
	if a.RunMode().RunsAPI() {
		if err = addAPI(ctx, a, cfg, store, k.Signer()); err != nil {
			return err
		}
	}
	if a.RunMode().RunsWorker() {
		sweep := command.NewSweepSessions(store, store, clock.System(), a.Logger())
		a.AddWorker(app.NewPollingLoop("session-sweep", cfg.SweepEvery, a.Logger(), sweep.Execute))
	}
	return a.Run(ctx)
}

// Console is every piece of the API, built from its ports so the tests can build it over fakes.
type Console struct {
	Handlers    httpapi.Handlers
	Guard       *httpapi.Guard
	SignInGuard *httpapi.SignInGuard
	Proxy       *proxy.Handler
}

type ConsoleDeps struct {
	Store            *sessionspg.Store
	Identity         *kagi.Client
	Upstream         *upstream.Client
	Contract         contract.Config
	PlatformTenantID ids.UUID
	PublicOrigin     string
	TrustedProxies   auth.TrustedProxies
	SignInLimiter    *httpkit.AddressLimiter
	Clock            clock.Clock
	Logger           *slog.Logger
}

func NewConsole(d ConsoleDeps) (*Console, error) {
	installed := d.Upstream.ListInstalled()
	sort.Strings(installed)
	operations, err := openapi.ReadOperations(contracts.FS, listContracted(installed))
	if err != nil {
		return nil, err
	}
	catalog, err := domain.NewCatalog(operations)
	if err != nil {
		return nil, err
	}
	scopes, err := openapi.ReadScopes(contracts.FS, listContracted(installed))
	if err != nil {
		return nil, err
	}
	login := command.LoginDeps{UnitOfWork: d.Store, Flows: d.Store, Sessions: d.Store, Identity: d.Identity, Clock: d.Clock,
		Logger: d.Logger, PlatformTenantID: d.PlatformTenantID}
	caller := command.NewCallProduct(command.CallProductDeps{UnitOfWork: d.Store, Sessions: d.Store, Identity: d.Identity,
		Upstream: d.Upstream, Clock: d.Clock, Logger: d.Logger})
	contracts, err := contract.NewSource(d.Contract, caller, d.Clock)
	if err != nil {
		return nil, err
	}
	origin := strings.TrimSuffix(d.PublicOrigin, "/")
	settings := command.NewTenantSettings(caller, time.Now, d.Logger)
	return &Console{
		Guard:       httpapi.NewGuard(d.Store, d.TrustedProxies, d.Clock, origin, d.Logger),
		SignInGuard: httpapi.NewSignInGuard(d.Store, d.Clock, origin, d.TrustedProxies, d.SignInLimiter, d.Logger),
		Proxy:       proxy.NewHandler(catalog, settings.ForgetOnChange(caller), d.Logger),
		Handlers: httpapi.Handlers{
			SignIn: httpapi.SignInHandlers{
				Start:          command.NewStartSignIn(login),
				Discover:       command.NewDiscoverSignIn(login),
				Password:       command.NewSubmitPassword(login),
				PasswordChange: command.NewChangePassword(login),
				MFASetup:       command.NewSetUpMFA(login),
				MFAConfirm:     command.NewConfirmMFA(login),
				MFAVerify:      command.NewVerifyMFA(login),
				PasswordReset:  command.NewRequestPasswordReset(login),
				ResetConfirm:   command.NewConfirmPasswordReset(login),
				Invitation:     command.NewAcceptInvitation(login),
				Recovery:       command.NewAcceptRecovery(login),
				SSOStart:       command.NewStartSSOSignIn(login),
				SSOFinish:      command.NewFinishSSOSignIn(login),
				Resume:         command.NewResumeSignIn(login),
			},
			Logout: command.NewLogout(login),
			ReadMe: query.NewReadMe(query.ReadMeDeps{Contracts: contracts, Settings: settings, Tokens: caller, Catalog: catalog, Installed: installed,
				OwnInstallation: d.Contract.Source == contract.SourceFile, Clock: d.Clock, Logger: d.Logger}),
			Catalog:    query.NewReadCatalog(catalog, scopes),
			ClientKeys: d.Identity.ListClientKeys,
			Logger:     d.Logger,
		},
	}, nil
}

// listContracted is every installed product whose contract the console carries; one without a contract here is
// still installed, but nothing of it is forwarded until the copy arrives.
func listContracted(installed []string) []string {
	var out []string
	for _, s := range installed {
		if _, err := contracts.FS.Open(s + ".v1.yaml"); err == nil {
			out = append(out, s)
		}
	}
	return out
}

// NewRouter puts the session guard in front of /bff and /api, the sign-in guard in front of the sign-in, and serves
// the SPA everywhere else.
func (c *Console) NewRouter() (http.Handler, error) {
	spa, err := webui.NewHandler()
	if err != nil {
		return nil, err
	}
	mux := http.NewServeMux()
	c.Handlers.MountBrowserRoutes(mux, c.SignInGuard)
	httpkit.NewAPI(guardedMux{ServeMux: mux, guard: c.Guard, signIn: c.SignInGuard}, httpapi.ListCatalog(), c.Handlers.Register)
	mux.Handle(proxy.Prefix, c.Guard.Wrap(c.Proxy))
	mux.Handle("/", spa)
	return httpkit.AddSecurityHeaders(mux), nil
}

// guardedMux puts the session guard in front of every route huma registers, and the sign-in guard in front of the
// sign-in, which runs before any session exists.
type guardedMux struct {
	*http.ServeMux
	guard  *httpapi.Guard
	signIn *httpapi.SignInGuard
}

func (m guardedMux) HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request)) {
	_, path, _ := strings.Cut(pattern, " ")
	if path == httpapi.SignInPrefix || strings.HasPrefix(path, httpapi.SignInPrefix+"/") {
		m.Handle(pattern, m.signIn.Wrap(http.HandlerFunc(handler)))
		return
	}
	m.Handle(pattern, m.guard.Wrap(http.HandlerFunc(handler)))
}

var _ humago.Mux = guardedMux{}

func addAPI(ctx context.Context, a *app.App, cfg Config, store *sessionspg.Store, signer keys.Signer) error {
	if err := cfg.checkAPI(); err != nil {
		return err
	}
	platform, err := cfg.readPlatformTenant()
	if err != nil {
		return err
	}
	identity := kagi.NewClient(cfg.Kagi, cfg.PublicOrigin, cfg.KagiURL, signer, clock.System())
	if err = identity.EnsureClientKey(ctx); err != nil {
		return err
	}
	up, err := upstream.NewClient(cfg.readUpstreams())
	if err != nil {
		return err
	}
	proxies, err := cfg.readTrustedProxies()
	if err != nil {
		return err
	}
	console, err := NewConsole(ConsoleDeps{Store: store, Identity: identity, Upstream: up, Contract: cfg.Contract,
		PlatformTenantID: platform, PublicOrigin: cfg.PublicOrigin, TrustedProxies: proxies,
		SignInLimiter: httpkit.NewAddressLimiter(cfg.SignInRatePerMinute, time.Minute, time.Now),
		Clock:         clock.System(), Logger: a.Logger()})
	if err != nil {
		return err
	}
	router, err := console.NewRouter()
	if err != nil {
		return err
	}
	a.AddHTTPAPI("http-api", router)
	return nil
}

// ExportSpec is the OpenAPI document of /bff, from routes registered on a mux thrown away.
func ExportSpec() ([]byte, error) {
	return httpkit.ExportSpec(httpapi.ListCatalog(), httpapi.Handlers{}.Register)
}
