//go:build integration

package integration

import (
	"os"
	"testing"
	"time"

	"github.com/kumi-blocks/libs/kumi-core/go/ids"
)

// TestServeTheConsoleToLookAt keeps the console with fakes running for a person to open in a browser. It runs only
// with MADO_DEMO=1, after make web, and stops after MADO_DEMO_MINUTES (default 20).
func TestServeTheConsoleToLookAt(t *testing.T) {
	if os.Getenv("MADO_DEMO") != "1" {
		t.Skip("set MADO_DEMO=1 to serve the console")
	}
	h := newHarness(t)
	tenant := ids.NewV7()
	setContract(tenant, "kura", "nagare")
	t.Logf("console: %s/bff/login?tenant=%s", h.mado.URL, tenant)
	minutes, err := time.ParseDuration(os.Getenv("MADO_DEMO_MINUTES") + "m")
	if err != nil || minutes <= 0 {
		minutes = 20 * time.Minute
	}
	time.Sleep(minutes)
}
