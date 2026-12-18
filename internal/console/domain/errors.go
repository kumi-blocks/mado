package domain

import "github.com/kumi-blocks/libs/kumi-core/go/errs"

var (
	ErrStepUpRequired       = errs.Define("MADO-0001", "step_up_required", 401, 16, "Second factor required")
	ErrSessionRequired      = errs.Define("MADO-0002", "session_required", 401, 16, "Sign in to the console")
	ErrCSRFRejected         = errs.Define("MADO-0003", "csrf_rejected", 403, 7, "Request not sent by the console")
	ErrOperationNotDeclared = errs.Define("MADO-0004", "operation_not_declared", 404, 5, "Operation not declared by the product")
	ErrLoginFailed          = errs.Define("MADO-0005", "login_failed", 400, 3, "Sign-in failed")
	ErrInvalidReturnTo      = errs.Define("MADO-0006", "invalid_return_to", 400, 3, "Invalid return address")
	ErrProductUnavailable   = errs.Define("MADO-0007", "product_unavailable", 502, 14, "Product unavailable")
	ErrRequestTooLarge      = errs.Define("MADO-0008", "request_too_large", 413, 3, "Request body too large")
	ErrPlatformOnly         = errs.Define("MADO-0009", "platform_only", 403, 7, "Only for platform operators")
	ErrInvalidPerson        = errs.Define("MADO-0010", "invalid_person", 400, 3, "Invalid person")
	ErrSignInExpired        = errs.Define("MADO-0011", "sign_in_expired", 400, 9, "Sign-in expired, start again")
	ErrPasswordExpired      = errs.Define("MADO-0012", "temporary_password_expired", 403, 9, "Temporary password expired")
	ErrSignInLocked         = errs.Define("MADO-0013", "sign_in_locked", 429, 8, "Too many sign-in attempts")
	ErrMFAFailed            = errs.Define("MADO-0014", "mfa_failed", 400, 3, "Wrong code")
	ErrTenantUnavailable    = errs.Define("MADO-0015", "tenant_unavailable", 403, 9, "Organization unavailable")
	ErrPasswordRejected     = errs.Define("MADO-0016", "password_rejected", 400, 3, "Password does not meet the policy")
)
