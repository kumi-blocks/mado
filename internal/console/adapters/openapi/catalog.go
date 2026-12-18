// Package openapi reads the product contracts into the operations the console may forward (ADR 24, section 3).
package openapi

import (
	"cmp"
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

// scopeBlock is the x-kumi-scopes extension at the root of a contract: every scope the product enforces, with the
// page it serves and its marks (ADR 32, 2.1 and 2.2).
type scopeBlock struct {
	Module string `yaml:"module"`
	Scopes []struct {
		Name        string `yaml:"name"`
		Description string `yaml:"description"`
		Label       struct {
			EN string `yaml:"en"`
			PT string `yaml:"pt"`
		} `yaml:"label"`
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

// ReadScopeDeclarations reads the x-kumi-scopes block of each service; a contract without one declares nothing yet.
func ReadScopeDeclarations(contracts fs.FS, services []string) ([]domain.ScopeDeclaration, error) {
	var all []domain.ScopeDeclaration
	for _, service := range services {
		raw, err := fs.ReadFile(contracts, service+".v1.yaml")
		if err != nil {
			return nil, fmt.Errorf("contract of %s: %w", service, err)
		}
		var doc document
		if err = yaml.Unmarshal(raw, &doc); err != nil {
			return nil, fmt.Errorf("contract of %s: %w", service, err)
		}
		all = append(all, doc.listDeclarations(service)...)
	}
	return all, nil
}

func (d document) listDeclarations(service string) []domain.ScopeDeclaration {
	if d.Scopes == nil {
		return nil
	}
	module := cmp.Or(d.Scopes.Module, service)
	out := make([]domain.ScopeDeclaration, 0, len(d.Scopes.Scopes))
	for _, s := range d.Scopes.Scopes {
		out = append(out, domain.ScopeDeclaration{Name: s.Name, Module: module, Description: s.Description,
			Label: domain.PageLabel{EN: s.Label.EN, PT: s.Label.PT}, Marks: s.Marks})
	}
	return out
}

func parseOperations(service string, raw []byte) ([]domain.Operation, error) {
	var doc document
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	stepUp := doc.buildStepUp()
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
			ops = append(ops, domain.Operation{Service: service, ID: entry.OperationID, Method: strings.ToUpper(method), Path: path,
				Permission: permission, NeedsMFA: stepUp(permission)})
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

// undeclaredStepUp is the step-up of the products whose contract has no x-kumi-scopes block yet: they change whether a
// whole tenant works or who first enters it, and Kanri (KANRI-0003) and Kagi (KAGI-0012) refuse them without the
// second factor with a 403 instead of the 401 of RFC 9470. It goes away with the block of each product (ADR 32, 2.2).
var undeclaredStepUp = []string{"kanri:tenants:lifecycle", "kagi:tenants:onboard"}

// buildStepUp answers whether a scope asks for the second factor before the console forwards it: the money and
// step_up marks of the contract, with Kumi's money scopes as the floor (ADR 32, 2.2).
func (d document) buildStepUp() func(permission string) bool {
	declared := map[string]bool{}
	for _, s := range d.listDeclarations("") {
		declared[s.Name] = s.IsStepUp()
	}
	return func(permission string) bool {
		if auth.IsMoneyPermission(auth.Permission(permission)) || declared[permission] {
			return true
		}
		return d.Scopes == nil && slices.Contains(undeclaredStepUp, permission)
	}
}
