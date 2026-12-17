// Package contracts holds the OpenAPI documents of the products the console forwards to, copied from each product
// by make contracts and checked against them in CI (ADR 24, section 3).
package contracts

import "embed"

//go:embed *.v1.yaml
var FS embed.FS
