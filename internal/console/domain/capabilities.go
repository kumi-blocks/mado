package domain

import (
	"fmt"
	"net/http"
	pathpkg "path"
	"slices"
	"sort"
)

const (
	ServiceKagi   = "kagi"
	ServiceKanri  = "kanri"
	ServiceKura   = "kura"
	ServiceNagare = "nagare"
	ServiceKiroku = "kiroku"
)

// platformServices are all the platform area may reach: the operator never sees customer data (ADR 24).
var platformServices = []string{ServiceKagi, ServiceKanri}

// organizationServices serve the tenant area whatever the contract: its identity and its own plan.
var organizationServices = []string{ServiceKagi, ServiceKanri}

// Operation is one operation of a product contract the console may forward.
type Operation struct {
	Service    string
	ID         string
	Method     string
	Path       string
	Permission string
	NeedsMFA   bool
}

// ReadName is the name the SPA knows the operation by.
func (o Operation) ReadName() string { return o.Service + "." + o.ID }

// Catalog is every operation of the installed products, matched as net/http matches its patterns.
type Catalog struct {
	services map[string]*serviceRoutes
}

type serviceRoutes struct {
	mux        *http.ServeMux
	operations map[string]Operation
	list       []Operation
}

func NewCatalog(operations []Operation) (catalog *Catalog, err error) {
	catalog = &Catalog{services: map[string]*serviceRoutes{}}
	defer func() {
		if r := recover(); r != nil {
			catalog, err = nil, fmt.Errorf("catalog: conflicting operations: %v", r)
		}
	}()
	noop := http.HandlerFunc(func(http.ResponseWriter, *http.Request) {})
	for _, op := range operations {
		routes, ok := catalog.services[op.Service]
		if !ok {
			routes = &serviceRoutes{mux: http.NewServeMux(), operations: map[string]Operation{}}
			catalog.services[op.Service] = routes
		}
		pattern := op.Method + " " + op.Path
		if _, dup := routes.operations[pattern]; dup {
			return nil, fmt.Errorf("catalog: %s declares %s twice", op.Service, pattern)
		}
		routes.mux.Handle(pattern, noop)
		routes.operations[pattern] = op
		routes.list = append(routes.list, op)
	}
	return catalog, nil
}

// FindOperation answers the declared operation a request of the SPA is for.
func (c *Catalog) FindOperation(service, method, path string) (Operation, bool) {
	routes, ok := c.services[service]
	if !ok || pathpkg.Clean(path) != path {
		return Operation{}, false
	}
	req, err := http.NewRequest(method, path, nil)
	if err != nil || req.URL.Path != path {
		return Operation{}, false
	}
	_, pattern := routes.mux.Handler(req)
	op, ok := routes.operations[pattern]
	if !ok || op.Method != method {
		return Operation{}, false
	}
	return op, true
}

func (c *Catalog) ListOperations(service string) []Operation {
	if routes, ok := c.services[service]; ok {
		return routes.list
	}
	return nil
}

// ListServices answers the services with operations, sorted.
func (c *Catalog) ListServices() []string {
	out := make([]string, 0, len(c.services))
	for service := range c.services {
		out = append(out, service)
	}
	sort.Strings(out)
	return out
}

// Contract is what the tenant contracted, with the products it may use.
type Contract struct {
	Name     string
	Status   string
	Plan     string
	Products map[string]ProductContract
}

type ProductContract struct {
	UsageBlocked bool
}

type ProductView struct {
	Name         string
	Installed    bool
	Contracted   bool
	UsageBlocked bool
}

// Capabilities is what the menu and the buttons of the SPA are built from (ADR 24, section 8).
type Capabilities struct {
	Products   []ProductView
	Operations []string
}

// IsReachable keeps the platform area to identity and control plane whatever the request names: the operator never
// reaches a customer product through the console, even where the product would refuse the token anyway.
func IsReachable(area Area, service string) bool {
	return area != AreaPlatform || slices.Contains(platformServices, service)
}

// ListVisibleServices is contracted ∩ installed for the tenant area, and only identity and control plane for the
// platform area.
func ListVisibleServices(area Area, installed []string, contract Contract) []string {
	var visible []string
	for _, service := range installed {
		switch {
		case area == AreaPlatform:
			if slices.Contains(platformServices, service) {
				visible = append(visible, service)
			}
		case slices.Contains(organizationServices, service):
			visible = append(visible, service)
		default:
			if _, ok := contract.Products[service]; ok {
				visible = append(visible, service)
			}
		}
	}
	sort.Strings(visible)
	return visible
}

// BuildCapabilities crosses the visible services with the scopes each product token was granted.
func BuildCapabilities(area Area, installed []string, contract Contract, catalog *Catalog, scopes map[string][]string) Capabilities {
	caps := Capabilities{Products: []ProductView{}, Operations: []string{}}
	if area == AreaTenant {
		caps.Products = listProducts(installed, contract)
	}
	for _, service := range ListVisibleServices(area, installed, contract) {
		granted := scopes[service]
		for _, op := range catalog.ListOperations(service) {
			if op.Permission == "" || slices.Contains(granted, op.Permission) {
				caps.Operations = append(caps.Operations, op.ReadName())
			}
		}
	}
	sort.Strings(caps.Operations)
	return caps
}

func listProducts(installed []string, contract Contract) []ProductView {
	names := map[string]bool{}
	for _, s := range installed {
		if !slices.Contains(organizationServices, s) {
			names[s] = true
		}
	}
	for s := range contract.Products {
		names[s] = true
	}
	products := make([]ProductView, 0, len(names))
	for name := range names {
		pc, contracted := contract.Products[name]
		products = append(products, ProductView{Name: name, Installed: slices.Contains(installed, name), Contracted: contracted,
			UsageBlocked: pc.UsageBlocked})
	}
	sort.Slice(products, func(i, j int) bool { return products[i].Name < products[j].Name })
	return products
}

const (
	MarkMoney        = "money"
	MarkStepUp       = "step_up"
	MarkPlatformOnly = "platform_only"
	MarkSeparated    = "separated"
)

// PageLabel names the console page a scope serves, in the languages of the profile editor (ADR 32, 2.1).
type PageLabel struct {
	EN string
	PT string
}

// ScopeDeclaration is one scope a product declares in its contract, with the page it serves and its marks.
type ScopeDeclaration struct {
	Name        string
	Module      string
	Description string
	Label       PageLabel
	Marks       []string
}

// IsStepUp says whether the console asks for the second factor before sending an operation of the scope.
func (s ScopeDeclaration) IsStepUp() bool {
	return slices.Contains(s.Marks, MarkMoney) || slices.Contains(s.Marks, MarkStepUp)
}
