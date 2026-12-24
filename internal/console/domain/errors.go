package domain

import (
	"errors"
	"fmt"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/errs"
)

var (
	ErrStepUpRequired       = errs.Define("MADO-0001", "step_up_required", 401, 16, "Second factor required")
	ErrSessionRequired      = errs.Define("MADO-0002", "session_required", 401, 16, "Sign in to the console")
	ErrCSRFRejected         = errs.Define("MADO-0003", "csrf_rejected", 403, 7, "Request not sent by the console")
	ErrOperationNotDeclared = errs.Define("MADO-0004", "operation_not_declared", 404, 5, "Operation not declared by the product")
	ErrLoginFailed          = errs.Define("MADO-0005", "login_failed", 400, 3, "Sign-in failed")
	ErrInvalidReturnTo      = errs.Define("MADO-0006", "invalid_return_to", 400, 3, "Invalid return address")
	ErrProductUnavailable   = errs.Define("MADO-0007", "product_unavailable", 502, 14, "Product unavailable")
	ErrRequestTooLarge      = errs.Define("MADO-0008", "request_too_large", 413, 3, "Request body too large")
	ErrSignInExpired        = errs.Define("MADO-0011", "sign_in_expired", 400, 9, "Sign-in expired, start again")
	ErrPasswordExpired      = errs.Define("MADO-0012", "temporary_password_expired", 403, 9, "Temporary password expired")
	ErrSignInLocked         = errs.Define("MADO-0013", "sign_in_locked", 429, 8, "Too many sign-in attempts")
	ErrMFAFailed            = errs.Define("MADO-0014", "mfa_failed", 400, 3, "Wrong code")
	ErrTenantUnavailable    = errs.Define("MADO-0015", "tenant_unavailable", 403, 9, "Organization unavailable")
	ErrPasswordRejected     = errs.Define("MADO-0016", "password_rejected", 400, 3, "Password does not meet the policy")
)

var (
	ErrAddressNotAllowed = errs.Define("MADO-0017", "address_not_allowed", 403, 7, "The organization does not allow the console from this address")
	ErrResetLinkExpired  = errs.Define("MADO-0018", "reset_link_expired", 400, 9, "The reset link expired or was already used")
	ErrSSOUnavailable    = errs.Define("MADO-0019", "sso_unavailable", 409, 9, "The email's domain has no single sign-on")
	ErrInvitationExpired = errs.Define("MADO-0020", "invitation_expired", 400, 9, "The invitation expired or was already used")
	ErrInvitationTaken   = errs.Define("MADO-0021", "invitation_taken", 409, 6, "Someone else has the email or the username of the invitation")
	ErrRecoveryExpired   = errs.Define("MADO-0022", "recovery_expired", 400, 9, "The recovery link expired, was cancelled or was already used")
	ErrRecoveryWaiting   = errs.Define("MADO-0023", "recovery_waiting", 409, 9, "The recovery link does not work yet")
	ErrMFACodeUsed       = errs.Define("MADO-0024", "mfa_code_used", 400, 3, "Code already used, wait for the next one")
)

// RecentMFA is the cause of an ErrStepUpRequired a product asked for with max_age (RFC 9470): how recent the second
// factor must be (ADR 40).
type RecentMFA struct {
	MaxAge time.Duration
}

func (r *RecentMFA) Error() string {
	return fmt.Sprintf("the second factor must be at most %d s old", int(r.MaxAge.Seconds()))
}

// ReadMaxAge answers how recent the second factor of a step-up must be, when the product said so.
func ReadMaxAge(err error) (time.Duration, bool) {
	var recent *RecentMFA
	if !errors.As(err, &recent) {
		return 0, false
	}
	return recent.MaxAge, true
}
