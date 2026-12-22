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
	Scopes     scopeBlock                           `yaml:"x-kumi-scopes"`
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

// scopeBlock is the x-kumi-scopes extension at the root of a contract: every scope the product enforces, with who
// calls it, on which tenant and its marks (ADR 32, 2.2, and ADR 42).
type scopeBlock struct {
	Scopes []scopeEntry `yaml:"scopes"`
}

type scopeEntry struct {
	auth.Scope `yaml:",inline"`

	Description string `yaml:"description"`
	Label       struct {
		EN string `yaml:"en"`
		PT string `yaml:"pt"`
	} `yaml:"label"`
}

func (s scopeEntry) has(mark string) bool { return slices.Contains(s.Marks, mark) }

func (s scopeEntry) movesMoney() bool {
	return s.has(domain.MarkMoney) || auth.IsMoneyPermission(s.Name)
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

// ReadScopes reads the scopes <service>.v1.yaml declares, for each service.
func ReadScopes(contracts fs.FS, services []string) ([]domain.Scope, error) {
	var all []domain.Scope
	for _, service := range services {
		raw, err := fs.ReadFile(contracts, service+".v1.yaml")
		if err != nil {
			return nil, fmt.Errorf("contract of %s: %w", service, err)
		}
		var doc document
		if err = yaml.Unmarshal(raw, &doc); err != nil {
			return nil, fmt.Errorf("contract of %s: %w", service, err)
		}
		for _, entry := range doc.Scopes.Scopes {
			all = append(all, domain.Scope{Scope: entry.Scope, Service: service, Description: entry.Description,
				LabelEN: entry.Label.EN, LabelPT: entry.Label.PT})
		}
	}
	return all, nil
}

func parseOperations(service string, raw []byte) ([]domain.Operation, error) {
	var doc document
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	scopes, err := doc.readScopes()
	if err != nil {
		return nil, err
	}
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
			permission, ok := doc.readTokenPermission(entry)
			if !ok {
				continue
			}
			if entry.OperationID == "" {
				return nil, fmt.Errorf("%s %s has no operationId", strings.ToUpper(method), path)
			}
			op, err := buildOperation(entry.OperationID, permission, scopes)
			if err != nil {
				return nil, err
			}
			op.Service, op.Method, op.Path = service, strings.ToUpper(method), path
			ops = append(ops, op)
		}
	}
	return ops, nil
}

// buildOperation gives an operation the rule of its scope, or none to one any token of the tenant may call.
func buildOperation(id, permission string, scopes map[string]scopeEntry) (domain.Operation, error) {
	scope, declared := scopes[permission]
	if permission != "" && !declared {
		return domain.Operation{}, fmt.Errorf("%s asks for the scope %s, which x-kumi-scopes does not declare", id, permission)
	}
	return domain.Operation{ID: id, Permission: permission, Callers: scope.Callers, MovesMoney: scope.movesMoney(),
		NeedsMFA: scope.movesMoney() || scope.has(domain.MarkStepUp), NeedsFreshMFA: scope.has(domain.MarkFreshMFA)}, nil
}

// readTokenPermission answers the scope of an operation the console may forward, with the default of the document.
func (d document) readTokenPermission(entry operationEntry) (string, bool) {
	security := d.Security
	if entry.Security != nil {
		security = *entry.Security
	}
	permission, ok := readPermission(security)
	return permission, ok && d.isTokenOnly(security)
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

// readScopes answers the scopes of the contract by name. One that does not say who calls it stops the startup, as it
// does in the product.
func (d document) readScopes() (map[string]scopeEntry, error) {
	scopes := make(map[string]scopeEntry, len(d.Scopes.Scopes))
	for _, scope := range d.Scopes.Scopes {
		if err := scope.Validate(); err != nil {
			return nil, err
		}
		scopes[string(scope.Name)] = scope
	}
	return scopes, nil
}
