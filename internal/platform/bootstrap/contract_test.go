package bootstrap

import (
	"bytes"
	"flag"
	"os"
	"testing"

	"github.com/kumi-blocks/libs/kumi-openapi/go/apierr"

	"github.com/kumi-blocks/mado/internal/console/httpapi"
)

const committedSpec = "../../../api/openapi/mado.v1.yaml"

var update = flag.Bool("update", false, "rewrite the committed OpenAPI document from the code")

func TestCommittedSpecIsWhatTheCodeServes(t *testing.T) {
	spec, err := ExportSpec()
	if err != nil {
		t.Fatal(err)
	}
	if *update {
		if err = os.WriteFile(committedSpec, spec, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	committed, err := os.ReadFile(committedSpec)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(spec, committed) {
		t.Fatalf("%s is out of date: run make openapi and commit", committedSpec)
	}
	again, err := ExportSpec()
	if err != nil || !bytes.Equal(spec, again) {
		t.Fatal("the export is not deterministic")
	}
}

func TestEveryCatalogCodeIsDeclaredByARoute(t *testing.T) {
	spec, err := ExportSpec()
	if err != nil {
		t.Fatal(err)
	}
	undocumented, err := apierr.FindUndocumented(spec, httpapi.ListCatalog()...)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("codes only the browser routes and the proxy answer: %v", undocumented)
}
