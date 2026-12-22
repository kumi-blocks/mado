package httpkit

import (
	"net/http"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel/propagation"
)

// NewTracedTransport opens a span for each call of the console and sends its traceparent. It sends nothing else of the
// context: the baggage is what the browser wrote.
func NewTracedTransport() http.RoundTripper {
	return otelhttp.NewTransport(http.DefaultTransport, otelhttp.WithPropagators(propagation.TraceContext{}))
}
