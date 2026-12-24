package httpapi

import (
	"net/http"
	"net/url"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"

	"github.com/kumi-blocks/mado/internal/console/command"
	"github.com/kumi-blocks/mado/internal/console/domain"
	"github.com/kumi-blocks/mado/internal/platform/httpkit"
)

// SSOCallbackPath is where the tenant's identity provider sends the browser back (ADR 34, point 1).
const SSOCallbackPath = "/bff/sso/callback"

const (
	signInPage       = "/sign-in"
	ssoErrorParam    = "sso_error"
	ssoContinueQuery = "sso=continue"
)

// ssoErrorReasons is what the sign-in screen learns of a refused return: never which check failed, so the
// provider's return is no oracle of who is invited.
var ssoErrorReasons = map[errs.Code]string{
	domain.ErrSignInExpired.Code:      "expired",
	domain.ErrProductUnavailable.Code: "unavailable",
	domain.ErrAddressNotAllowed.Code:  "address",
	domain.ErrSignInLocked.Code:       "locked",
}

// finishSSO is the provider's return, a navigation of another site, so it carries no CSRF header: the SSO cookie
// names the flow and the state must be the one Kagi answered. It always drops the SSO cookie. Done, the session opens
// and the browser goes where the sign-in was asked from; at a second factor, the sign-in screen goes on with it.
func (h Handlers) finishSSO(w http.ResponseWriter, r *http.Request) {
	var flowID string
	if cookie, err := r.Cookie(httpkit.SSOCookie); err == nil {
		flowID = cookie.Value
	}
	q := r.URL.Query()
	result, err := h.SignIn.SSOFinish.Execute(r.Context(), command.FinishSSOSignInInput{FlowID: flowID, Client: ReadSignInClient(r.Context()),
		State: q.Get("state"), Code: q.Get("code"), Error: q.Get("error")})
	ssoCookie := buildSSOCookie("", -1)
	http.SetCookie(w, &ssoCookie)
	w.Header().Set("Cache-Control", "no-store")
	if err != nil {
		http.Redirect(w, r, signInPage+"?"+url.Values{ssoErrorParam: {h.readSSOReason(r, err)}}.Encode(), http.StatusSeeOther)
		return
	}
	if result.Session == nil {
		http.Redirect(w, r, signInPage+"?"+ssoContinueQuery, http.StatusSeeOther)
		return
	}
	s := result.Session
	for _, c := range []http.Cookie{buildCookie(httpkit.SignInCookie, "", -1),
		buildCookie(httpkit.SessionCookie, s.ID, int(s.ExpiresAt.Sub(s.CreatedAt).Seconds()))} {
		http.SetCookie(w, &c)
	}
	http.Redirect(w, r, result.ReturnTo, http.StatusSeeOther)
}

func (h Handlers) readSSOReason(r *http.Request, err error) string {
	kerr, ok := errs.As(err)
	if !ok {
		h.Logger.ErrorContext(r.Context(), "finish a sign-in through the identity provider", "error", err)
		return "unavailable"
	}
	if reason, known := ssoErrorReasons[kerr.Code()]; known {
		return reason
	}
	return "failed"
}

// buildSSOCookie is the only SameSite=Lax cookie of the console: the provider's return is a navigation from another
// site, which never brings a Strict cookie (ADR 34, point 1, step 3).
func buildSSOCookie(value string, maxAge int) http.Cookie {
	c := buildCookie(httpkit.SSOCookie, value, maxAge) //nolint:gosec // buildCookie sets Secure and HttpOnly
	c.SameSite = http.SameSiteLaxMode
	return c
}
