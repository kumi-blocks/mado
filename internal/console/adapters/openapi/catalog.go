// Package openapi reads the product contracts into the operations the console may forward (ADR 24, section 3).
package openapi

import (
	"fmt"
	"io/fs"
	"slices"
	"sort"
	"strings"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"go.yaml.in/yaml/v3"

	"github.com/kumi-blocks/mado/internal/console/domain"
)

var methods = []string{"get", "put", "post", "delete", "patch"}

type document struct {
	Scopes     *scopeBlock                          `yaml:"x-kumi-scopes"`
	Security   []map[string][]string                `yaml:"security"`
	Paths      map[string]map[string]operationEntry `yaml:"paths"`
	Components struct {
		SecuritySchemes map[string]struct {
			Type string `yaml:"type"`
		} `yaml:"securitySchemes"`
	} `yaml:"components"`
}

// isTokenScheme says whether a scheme is the token of a person or an app (bearer or DPoP), the only one the console
// holds; an operation that asks for anything else, such as the client assertion of Kagi's sign-in, is not forwarded.
func (d document) isTokenScheme(name string) bool {
	scheme, ok := d.Components.SecuritySchemes[name]
	return ok && scheme.Type == "http"
}

// scopeBlock is the x-kumi-scopes extension at the root of a contract: every scope the product enforces, with its
// marks (ADR 32, 2.2). The label of each scope reaches the console from Kagi's GET /v1/scopes.
type scopeBlock struct {
	Scopes []struct {
		Name  string   `yaml:"name"`
		Marks []string `yaml:"marks"`
	} `yaml:"scopes"`
}

type operationEntry struct {
	OperationID string                 `yaml:"operationId"`
	Security    *[]map[string][]string `yaml:"security"`
}

// ReadOperations reads <service>.v1.yaml for each service. An operation with no scope is public and is not forwarded:
// the browser has no reason to reach it through the console.
func ReadOperations(contracts fs.FS, services []string) ([]domain.Operation, error) {
	var all []domain.Operation
	for _, service := range services {
		raw, err := fs.ReadFile(contracts, service+".v1.yaml")
		if err != nil {
			return nil, fmt.Errorf("contract of %s: %w", service, err)
		}
		ops, err := parseOperations(service, raw)
		if err != nil {
			return nil, fmt.Errorf("contract of %s: %w", service, err)
		}
		all = append(all, ops...)
	}
	return all, nil
}

func parseOperations(service string, raw []byte) ([]domain.Operation, error) {
	var doc document
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	money, stepUp, freshMFA := doc.readMarked(domain.MarkMoney), doc.readMarked(domain.MarkStepUp), doc.readMarked(domain.MarkFreshMFA)
	paths := make([]string, 0, len(doc.Paths))
	for p := range doc.Paths {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	var ops []domain.Operation
	for _, path := range paths {
		for _, method := range methods {
			entry, ok := doc.Paths[path][method]
			if !ok {
				continue
			}
			security := doc.Security
			if entry.Security != nil {
				security = *entry.Security
			}
			permission, ok := readPermission(security)
			if !ok || !doc.isTokenOnly(security) {
				continue
			}
			if entry.OperationID == "" {
				return nil, fmt.Errorf("%s %s has no operationId", strings.ToUpper(method), path)
			}
			movesMoney := money[permission] || auth.IsMoneyPermission(auth.Permission(permission))
			ops = append(ops, domain.Operation{Service: service, ID: entry.OperationID, Method: strings.ToUpper(method), Path: path,
				Permission: permission, MovesMoney: movesMoney, NeedsMFA: movesMoney || stepUp[permission], NeedsFreshMFA: freshMFA[permission]})
		}
	}
	return ops, nil
}

func (d document) isTokenOnly(security []map[string][]string) bool {
	for _, requirement := range security {
		for name := range requirement {
			if !d.isTokenScheme(name) {
				return false
			}
		}
	}
	return true
}

// readPermission answers the one scope an operation asks for, or "" for one that any token of the tenant may call.
// Public operations and those that accept any of several scopes stay out of the console.
func readPermission(security []map[string][]string) (string, bool) {
	if len(security) == 0 {
		return "", false
	}
	var scopes []string
	for _, requirement := range security {
		for _, s := range requirement {
			for _, scope := range s {
				if !slices.Contains(scopes, scope) {
					scopes = append(scopes, scope)
				}
			}
		}
	}
	switch len(scopes) {
	case 0:
		return "", true
	case 1:
		return scopes[0], true
	default:
		return "", false
	}
}

// readMarked answers the scopes of the contract with the mark. Kagi's contract has no x-kumi-scopes block: its marks
// reach the screens with its GET /v1/scopes.
func (d document) readMarked(mark string) map[string]bool {
	marked := map[string]bool{}
	if d.Scopes == nil {
		return marked
	}
	for _, s := range d.Scopes.Scopes {
		if slices.Contains(s.Marks, mark) {
			marked[s.Name] = true
		}
	}
	return marked
}
