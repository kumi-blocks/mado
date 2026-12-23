package domain

import (
	"fmt"
	"net/http"
	pathpkg "path"
	"slices"
	"sort"
	"time"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-tenancy/go/tenancy"
)

const (
	ServiceKagi   = "kagi"
	ServiceKanri  = "kanri"
	ServiceKura   = "kura"
	ServiceNagare = "nagare"
	ServiceKiroku = "kiroku"
	ServiceMamori = "mamori"
)

// extensions come with any product and are never contracted: the customer turns them on and off (ADR 41).
var extensions = []string{ServiceKiroku, ServiceNagare}

func IsExtension(service string) bool { return slices.Contains(extensions, service) }

// platformServices are all the platform area may reach: the operator never sees customer data (ADR 24). Kiroku answers
// it with the trail of Kumi's own acts (ADR 41).
var platformServices = []string{ServiceKagi, ServiceKanri, ServiceKiroku}

// organizationServices serve the tenant area whatever the contract: its identity and its own plan.
var organizationServices = []string{ServiceKagi, ServiceKanri}

// Operation is one operation of a product contract the console may forward.
type Operation struct {
	Service    string
	ID         string
	Method     string
	Path       string
	Permission string
	// Callers are the callers of the scope; an operation without one takes any token.
	Callers []auth.Caller
	// MovesMoney is the money mark, the only one the console checks before it sends the operation. NeedsMFA is money and
	// step_up, and NeedsFreshMFA is fresh_mfa: the screens warn about them, and the product enforces them (ADR 40).
	MovesMoney    bool
	NeedsMFA      bool
	NeedsFreshMFA bool
}

// Takes says whether a session of the area is a caller of the operation (ADR 42, section 7).
func (o Operation) Takes(area Area) bool {
	return o.Permission == "" || auth.Scope{Callers: o.Callers}.Takes(area.readCaller())
}

// Scope is one scope of a product contract, with the words the screens show it by.
type Scope struct {
	auth.Scope

	Service     string
	Description string
	LabelEN     string
	LabelPT     string
}

// ReadName is the name the SPA knows the operation by.
func (o Operation) ReadName() string { return o.Service + "." + o.ID }

// Catalog is every operation of the installed products, matched as net/http matches its patterns.
type Catalog struct {
	services map[string]*serviceRoutes
}

type serviceRoutes struct {
	mux        *http.ServeMux
	operations map[string]Operation
	list       []Operation
}

func NewCatalog(operations []Operation) (catalog *Catalog, err error) {
	catalog = &Catalog{services: map[string]*serviceRoutes{}}
	defer func() {
		if r := recover(); r != nil {
			catalog, err = nil, fmt.Errorf("catalog: conflicting operations: %v", r)
		}
	}()
	noop := http.HandlerFunc(func(http.ResponseWriter, *http.Request) {})
	for _, op := range operations {
		routes, ok := catalog.services[op.Service]
		if !ok {
			routes = &serviceRoutes{mux: http.NewServeMux(), operations: map[string]Operation{}}
			catalog.services[op.Service] = routes
		}
		pattern := op.Method + " " + op.Path
		if _, dup := routes.operations[pattern]; dup {
			return nil, fmt.Errorf("catalog: %s declares %s twice", op.Service, pattern)
		}
		routes.mux.Handle(pattern, noop)
		routes.operations[pattern] = op
		routes.list = append(routes.list, op)
	}
	return catalog, nil
}

// FindOperation answers the declared operation a request of the SPA is for, whoever calls it.
func (c *Catalog) FindOperation(service, method, path string) (Operation, bool) {
	routes, ok := c.services[service]
	if !ok || pathpkg.Clean(path) != path {
		return Operation{}, false
	}
	req, err := http.NewRequest(method, path, nil)
	if err != nil || req.URL.Path != path {
		return Operation{}, false
	}
	_, pattern := routes.mux.Handler(req)
	op, ok := routes.operations[pattern]
	if !ok || op.Method != method {
		return Operation{}, false
	}
	return op, true
}

func (c *Catalog) ListOperations(service string) []Operation {
	if routes, ok := c.services[service]; ok {
		return routes.list
	}
	return nil
}

// ListServices answers the services with operations, sorted.
func (c *Catalog) ListServices() []string {
	out := make([]string, 0, len(c.services))
	for service := range c.services {
		out = append(out, service)
	}
	sort.Strings(out)
	return out
}

// Contract is what the tenant contracted, with the products it may use, and its extensions, on or off.
type Contract struct {
	Name       string
	Kind       tenancy.Kind
	Status     string
	Plan       string
	Products   map[string]ProductContract
	Extensions map[string]ExtensionSwitch
}

type ProductContract struct {
	UsageBlocked bool
}

// ExtensionSwitch is an extension as the contract source answered it. EffectiveAt is when Desired takes over from
// Enabled, so a contract kept for a while still turns at the right instant.
type ExtensionSwitch struct {
	Enabled     bool
	Desired     bool
	EffectiveAt *time.Time
	AlwaysOn    bool
}

func (e ExtensionSwitch) IsOn(now time.Time) bool {
	if e.EffectiveAt != nil && !now.Before(*e.EffectiveAt) {
		return e.Desired
	}
	return e.Enabled
}

// isServed says whether the service answers the tenant in this installation. A byoc tenant runs its products and
// extensions in its own; here it only has its account, with the trail of it (ADR 39, section 7).
func (c Contract) isServed(service string) bool {
	if c.Kind == tenancy.KindBYOC {
		return service == ServiceKiroku
	}
	if _, ok := c.Extensions[service]; ok {
		return true
	}
	_, ok := c.Products[service]
	return ok
}

type ProductView struct {
	Name         string
	Installed    bool
	Contracted   bool
	UsageBlocked bool
}

type ExtensionView struct {
	Name      string
	Installed bool
	Enabled   bool
	AlwaysOn  bool
}

// Capabilities is what the menu and the buttons of the SPA are built from (ADR 24, section 8).
type Capabilities struct {
	Products   []ProductView
	Extensions []ExtensionView
	Operations []string
}

// IsReachable keeps the platform area to identity, control plane and its own trail whatever the request names: the
// operator never reaches a customer product through the console, even where the product would refuse the token anyway.
func IsReachable(area Area, service string) bool {
	return area != AreaPlatform || slices.Contains(platformServices, service)
}

// ListVisibleServices is contracted ∩ installed for the tenant area, and only platformServices for the platform area.
// An extension that is off stays: the screens say it is off, and Kiroku's trail still reads.
func ListVisibleServices(area Area, installed []string, contract Contract) []string {
	var visible []string
	for _, service := range installed {
		switch {
		case area == AreaPlatform:
			if slices.Contains(platformServices, service) {
				visible = append(visible, service)
			}
		case slices.Contains(organizationServices, service):
			visible = append(visible, service)
		case contract.isServed(service):
			visible = append(visible, service)
		}
	}
	sort.Strings(visible)
	return visible
}

// BuildCapabilities crosses the visible services with the scopes each product token was granted and the callers of each
// operation.
func BuildCapabilities(area Area, installed []string, contract Contract, catalog *Catalog, scopes map[string][]string, now time.Time) Capabilities {
	caps := Capabilities{Products: []ProductView{}, Extensions: []ExtensionView{}, Operations: []string{}}
	if area == AreaTenant {
		caps.Products = listProducts(installed, contract)
		caps.Extensions = listExtensions(installed, contract, now)
	}
	for _, service := range ListVisibleServices(area, installed, contract) {
		granted := scopes[service]
		for _, op := range catalog.ListOperations(service) {
			if op.Takes(area) && (op.Permission == "" || slices.Contains(granted, op.Permission)) {
				caps.Operations = append(caps.Operations, op.ReadName())
			}
		}
	}
	sort.Strings(caps.Operations)
	return caps
}

func listProducts(installed []string, contract Contract) []ProductView {
	names := map[string]bool{}
	for _, s := range installed {
		if !slices.Contains(organizationServices, s) && !IsExtension(s) {
			names[s] = true
		}
	}
	for s := range contract.Products {
		names[s] = true
	}
	products := make([]ProductView, 0, len(names))
	for name := range names {
		pc, contracted := contract.Products[name]
		products = append(products, ProductView{Name: name, Installed: slices.Contains(installed, name), Contracted: contracted,
			UsageBlocked: pc.UsageBlocked})
	}
	sort.Slice(products, func(i, j int) bool { return products[i].Name < products[j].Name })
	return products
}

func listExtensions(installed []string, contract Contract, now time.Time) []ExtensionView {
	views := make([]ExtensionView, 0, len(contract.Extensions))
	for name, e := range contract.Extensions {
		views = append(views, ExtensionView{Name: name, Installed: slices.Contains(installed, name), Enabled: e.IsOn(now), AlwaysOn: e.AlwaysOn})
	}
	sort.Slice(views, func(i, j int) bool { return views[i].Name < views[j].Name })
	return views
}

const (
	MarkMoney     = "money"
	MarkStepUp    = "step_up"
	MarkFreshMFA  = "fresh_mfa"
	MarkSeparated = "separated"
)
