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
)
