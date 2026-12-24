//go:build integration

package integration

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/getkin/kin-openapi/openapi3filter"
	"github.com/getkin/kin-openapi/routers"

	"github.com/kumi-blocks/libs/kumi-auth/go/auth"
	"github.com/kumi-blocks/libs/kumi-core/go/errs"
	"github.com/kumi-blocks/libs/kumi-core/go/ids"
	"github.com/kumi-blocks/libs/kumi-tenancy/go/tenancy"

	productcontracts "github.com/kumi-blocks/mado/contracts"
)

// e2eMamori stands in for Mamori. The routes, the scopes with their callers and marks, the status of each answer and
// the errors come from contracts/mamori.v1.yaml, and every request and answer is checked against it, so the stand-in
// cannot drift from the contract without failing the test. What only Mamori does, such as running an expression, is
// told to it by the test.
type e2eMamori struct {
	t        *testing.T
	url      string
	contract *openapi3.T
	problems map[errs.Code]errs.Problem

	mu          sync.Mutex
	down        bool
	policies    []*mamoriPolicy
	contexts    []*mamoriContext
	decisions   []*mamoriDecision
	simulations []*mamoriSimulation
	report      map[string]any
}

type mamoriContent struct {
	Rules           []map[string]any `json:"rules"`
	Limits          []map[string]any `json:"limits"`
	ReviewExpiresIn int64            `json:"review_expires_in"`
}

type mamoriPolicySummary struct {
	ID               string    `json:"id"`
	Name             string    `json:"name"`
	Revision         int64     `json:"revision"`
	PublishedVersion int64     `json:"published_version,omitempty"`
	CreatedAt        time.Time `json:"created_at"`
	UpdatedAt        time.Time `json:"updated_at"`
}

type mamoriPolicy struct {
	mamoriPolicySummary
	mamoriContent
	KeptMetadata mamoriKept `json:"kept_metadata"`
	versions     []mamoriVersion
}

// mamoriKept is always empty: the rules of the walk read no metadata.
type mamoriKept struct {
	All  bool     `json:"all"`
	Keys []string `json:"keys"`
}

type mamoriVersionSummary struct {
	Version      int64     `json:"version"`
	PublishedBy  string    `json:"published_by"`
	PublishedAt  time.Time `json:"published_at"`
	RevertedFrom int64     `json:"reverted_from,omitempty"`
}

type mamoriVersion struct {
	mamoriVersionSummary
	mamoriContent
	PolicyID string `json:"policy_id"`
}

type mamoriContext struct {
	Context   string    `json:"context"`
	PolicyID  string    `json:"policy_id"`
	Mode      string    `json:"mode"`
	Revision  int64     `json:"revision"`
	UpdatedAt time.Time `json:"updated_at"`
}

type mamoriFinding struct {
	Kind   string `json:"kind"`
	Code   string `json:"code"`
	Effect string `json:"effect"`
	Reason string `json:"reason"`
}

type mamoriDecisionRecord struct {
	ID             string          `json:"id"`
	Context        string          `json:"context"`
	Operation      string          `json:"operation"`
	Asset          string          `json:"asset"`
	Amount         string          `json:"amount"`
	Status         string          `json:"status"`
	Attempt        int64           `json:"attempt"`
	Outcome        string          `json:"outcome"`
	Verdict        string          `json:"verdict"`
	Mode           string          `json:"mode"`
	Policy         map[string]any  `json:"policy"`
	Findings       []mamoriFinding `json:"findings"`
	ClientID       string          `json:"client_id"`
	IdempotencyKey string          `json:"idempotency_key"`
	Late           bool            `json:"late"`
	CreatedAt      time.Time       `json:"created_at"`
	DecidedAt      time.Time       `json:"decided_at"`
	ExpiresAt      *time.Time      `json:"expires_at,omitempty"`
	SettledAt      *time.Time      `json:"settled_at,omitempty"`
}

type mamoriReview struct {
	Resolution string    `json:"resolution"`
	Reason     string    `json:"reason"`
	ReviewedBy string    `json:"reviewed_by"`
	ReviewedAt time.Time `json:"reviewed_at"`
}

type mamoriReviewedDecision struct {
	mamoriDecisionRecord
	Review *mamoriReview `json:"review,omitempty"`
}

type mamoriDecision struct {
	mamoriReviewedDecision
	Request map[string]any `json:"request,omitempty"`
	ask     mamoriAsk
}

type mamoriSimulationSummary struct {
	ID          string         `json:"id"`
	Policy      map[string]any `json:"policy"`
	Context     string         `json:"context"`
	Mode        string         `json:"mode"`
	From        time.Time      `json:"from"`
	To          time.Time      `json:"to"`
	Status      string         `json:"status"`
	Evaluated   int64          `json:"evaluated"`
	RequestedBy string         `json:"requested_by"`
	CreatedAt   time.Time      `json:"created_at"`
	FinishedAt  *time.Time     `json:"finished_at,omitempty"`
}

type mamoriSimulation struct {
	mamoriSimulationSummary
	Report map[string]any `json:"report,omitempty"`
}

// mamoriAsk is what an app asks for, with what the policy says about it.
type mamoriAsk struct {
	context string
	// amount is in cents of BRL.
	amount    int64
	verdict   string
	findings  []mamoriFinding
	initiator string
	// limitDenies says that other transactions used up a limit that denies since then.
	limitDenies bool
}

// mamoriRefusal is an error of the contract; the contract gives its status and title.
type mamoriRefusal struct {
	code   errs.Code
	detail string
	fields []errs.FieldError
}

func (r *mamoriRefusal) Error() string { return string(r.code) + ": " + r.detail }

// mamoriHandler answers the body of the operation's success, or a mamoriRefusal. It runs with the stand-in locked.
type mamoriHandler func(r *http.Request) (any, error)

const mamoriDown errs.Code = "KUMI-0015"

func startE2EMamori(t *testing.T, kagiURL string, keys auth.KeySet) *e2eMamori {
	t.Helper()
	spec, err := productcontracts.FS.ReadFile("mamori.v1.yaml")
	if err != nil {
		t.Fatal(err)
	}
	contract, err := openapi3.NewLoader().LoadFromData(spec)
	if err != nil {
		t.Fatal(err)
	}
	policy, err := auth.NewRoutePolicyFromOpenAPI(spec, "bearerAuth", "dpopAuth")
	if err != nil {
		t.Fatal(err)
	}
	verifier, err := auth.NewVerifier(keys, kagiURL, "mamori", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	server := httptest.NewUnstartedServer(mux)
	m := &e2eMamori{t: t, url: "http://" + server.Listener.Addr().String(), contract: contract,
		problems: readMamoriProblems(t, contract)}
	proofs, err := auth.NewProofVerifier(auth.ProofConfig{Origins: []string{m.url}})
	if err != nil {
		t.Fatal(err)
	}
	authenticate := auth.NewMiddleware(verifier, policy, tenancy.IDResolver{}, newTestLogger(t), auth.WithProofVerifier(proofs))
	handlers := m.listHandlers()
	for _, pattern := range policy.ListPatterns() {
		route, _ := policy.ReadRoute(pattern)
		mux.Handle(pattern, m.checkContract(authenticate(m.serve(route.OperationID, handlers[route.OperationID]))))
	}
	server.Start()
	t.Cleanup(server.Close)
	return m
}

func readMamoriProblems(t *testing.T, contract *openapi3.T) map[errs.Code]errs.Problem {
	t.Helper()
	var declared []errs.Problem
	if err := json.Unmarshal([]byte(toJSON(t, contract.Extensions["x-kumi-errors"])), &declared); err != nil {
		t.Fatal(err)
	}
	problems := make(map[errs.Code]errs.Problem, len(declared))
	for _, problem := range declared {
		problem.Type = errs.TypeBaseURI + string(problem.Code)
		problems[problem.Code] = problem
	}
	return problems
}

// listHandlers are the operations a person may call. The ones left out take only an app, and the contract's scopes
// refuse the console before it gets to them.
func (m *e2eMamori) listHandlers() map[string]mamoriHandler {
	return map[string]mamoriHandler{
		"listPolicies":       m.listPolicies,
		"createPolicy":       m.createPolicy,
		"getPolicy":          m.getPolicy,
		"updatePolicyDraft":  m.updatePolicyDraft,
		"publishPolicy":      m.publishPolicy,
		"revertPolicy":       m.revertPolicy,
		"listPolicyVersions": m.listPolicyVersions,
		"getPolicyVersion":   m.getPolicyVersion,
		"listContexts":       m.listContexts,
		"putContext":         m.putContext,
		"listDecisions":      m.listDecisions,
		"getDecision":        m.getDecision,
		"listReviews":        m.listReviews,
		"approveReview":      m.approveReview,
		"refuseReview":       m.refuseReview,
		"listSimulations":    m.listSimulations,
		"createSimulation":   m.createSimulation,
		"getSimulation":      m.getSimulation,
	}
}

// findOperation answers the operation of the pattern the request matched.
func (m *e2eMamori) findOperation(r *http.Request) *routers.Route {
	_, path, _ := strings.Cut(r.Pattern, " ")
	item := m.contract.Paths.Value(path)
	return &routers.Route{Spec: m.contract, Path: path, PathItem: item, Method: r.Method, Operation: item.GetOperation(r.Method)}
}

// checkContract fails the test when the console sends, or the stand-in answers, what the contract does not have.
func (m *e2eMamori) checkContract(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		route := m.findOperation(r)
		input := &openapi3filter.RequestValidationInput{Request: r, Route: route, PathParams: map[string]string{},
			Options: &openapi3filter.Options{AuthenticationFunc: openapi3filter.NoopAuthenticationFunc, MultiError: true}}
		for _, param := range append(slices.Clone(route.PathItem.Parameters), route.Operation.Parameters...) {
			if param.Value.In == openapi3.ParameterInPath {
				input.PathParams[param.Value.Name] = r.PathValue(param.Value.Name)
			}
		}
		if err := openapi3filter.ValidateRequest(r.Context(), input); err != nil {
			m.t.Errorf("the console sent Mamori a %s %s outside the contract: %v", r.Method, r.URL, err)
		}
		recorder := httptest.NewRecorder()
		next.ServeHTTP(recorder, r)
		body := recorder.Body.Bytes()
		answer := &openapi3filter.ResponseValidationInput{RequestValidationInput: input, Status: recorder.Code,
			Header: recorder.Header(), Body: io.NopCloser(bytes.NewReader(body)),
			Options: &openapi3filter.Options{IncludeResponseStatus: true, MultiError: true}}
		if err := openapi3filter.ValidateResponse(r.Context(), answer); err != nil {
			m.t.Errorf("the stand-in of Mamori answered %s %s with %d outside the contract: %v", r.Method, r.URL, recorder.Code, err)
		}
		m.checkDeclaredCode(route.Operation, recorder.Code, body)
		for name, values := range recorder.Header() {
			w.Header()[name] = values
		}
		w.WriteHeader(recorder.Code)
		_, _ = w.Write(body)
	})
}

func (m *e2eMamori) checkDeclaredCode(operation *openapi3.Operation, status int, body []byte) {
	if status < http.StatusBadRequest {
		return
	}
	var problem errs.Problem
	declared, _ := operation.Extensions["x-kumi-error-codes"].([]any)
	if err := json.Unmarshal(body, &problem); err != nil || !slices.Contains(declared, any(string(problem.Code))) {
		m.t.Errorf("%s does not declare the error %s", operation.OperationID, body)
	}
}

func (m *e2eMamori) serve(operationID string, handle mamoriHandler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if handle == nil {
			m.t.Errorf("the stand-in of Mamori has no %s", operationID)
			m.writeRefusal(w, r, &mamoriRefusal{code: mamoriDown, detail: operationID + " is not simulated"})
			return
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.down {
			m.writeRefusal(w, r, &mamoriRefusal{code: mamoriDown, detail: "Mamori is out of reach"})
			return
		}
		body, err := handle(r)
		if err != nil {
			m.writeRefusal(w, r, err)
			return
		}
		writeJSON(w, m.readSuccess(r), body)
	})
}

func (m *e2eMamori) readSuccess(r *http.Request) int {
	for code := range m.findOperation(r).Operation.Responses.Map() {
		if status, err := strconv.Atoi(code); err == nil && status < http.StatusMultipleChoices {
			return status
		}
	}
	return http.StatusOK
}

func (m *e2eMamori) writeRefusal(w http.ResponseWriter, r *http.Request, err error) {
	refusal, ok := err.(*mamoriRefusal)
	if !ok {
		m.t.Errorf("the stand-in of Mamori failed %s %s: %v", r.Method, r.URL, err)
		refusal = &mamoriRefusal{code: "KUMI-0014"}
	}
	problem := m.problems[refusal.code]
	problem.Detail, problem.Instance, problem.Errors = refusal.detail, r.URL.Path, refusal.fields
	_ = errs.WriteProblem(w, problem)
}

func listOnePage[T any](items []T) map[string]any {
	return map[string]any{"data": append([]T{}, items...), "page": map[string]any{"has_more": false}}
}

func readMamoriCaller(r *http.Request) string {
	claims, _ := auth.FromContext(r.Context())
	return claims.Subject
}

func refuseRevision(current int64) error {
	return &mamoriRefusal{code: "MAMORI-0003", detail: fmt.Sprintf("the current revision is %d", current)}
}

func (m *e2eMamori) findPolicy(id string) *mamoriPolicy {
	for _, policy := range m.policies {
		if policy.ID == id {
			return policy
		}
	}
	return nil
}

func (m *e2eMamori) readPolicy(r *http.Request) (*mamoriPolicy, error) {
	if policy := m.findPolicy(r.PathValue("policy_id")); policy != nil {
		return policy, nil
	}
	return nil, &mamoriRefusal{code: "KUMI-0005", detail: "policy not found"}
}

func (m *e2eMamori) listPolicies(*http.Request) (any, error) {
	summaries := make([]mamoriPolicySummary, 0, len(m.policies))
	for _, policy := range m.policies {
		summaries = append(summaries, policy.mamoriPolicySummary)
	}
	return listOnePage(summaries), nil
}

func (m *e2eMamori) createPolicy(r *http.Request) (any, error) {
	var body struct {
		Name string `json:"name"`
		mamoriContent
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		return nil, err
	}
	for _, policy := range m.policies {
		if policy.Name == body.Name {
			return nil, &mamoriRefusal{code: "MAMORI-0002", detail: "a policy has this name"}
		}
	}
	now := time.Now().UTC()
	policy := &mamoriPolicy{mamoriContent: body.mamoriContent, KeptMetadata: mamoriKept{Keys: []string{}}, mamoriPolicySummary: mamoriPolicySummary{
		ID: ids.NewV7().String(), Name: body.Name, Revision: 1, CreatedAt: now, UpdatedAt: now}}
	m.policies = append(m.policies, policy)
	return policy, nil
}

func (m *e2eMamori) getPolicy(r *http.Request) (any, error) { return m.readPolicy(r) }

var readsAmount = regexp.MustCompile(`\bamount\b`)

// checkRules finds the one mistake of an expression the stand-in knows: a rule on the amount of no asset.
func checkRules(rules []map[string]any) error {
	var fields []errs.FieldError
	for i, rule := range rules {
		if rule["asset"] == nil && readsAmount.MatchString(fmt.Sprint(rule["expression"])) {
			fields = append(fields, errs.FieldError{Field: fmt.Sprintf("body.rules[%d].expression", i), Code: "MAMORI-0001",
				Message: "a rule that reads amount must name its asset"})
		}
	}
	if len(fields) == 0 {
		return nil
	}
	return &mamoriRefusal{code: "MAMORI-0001", detail: "the policy is not valid", fields: fields}
}

func (m *e2eMamori) updatePolicyDraft(r *http.Request) (any, error) {
	policy, err := m.readPolicy(r)
	if err != nil {
		return nil, err
	}
	var body struct {
		Revision int64 `json:"revision"`
		mamoriContent
	}
	if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
		return nil, err
	}
	if body.Revision != policy.Revision {
		return nil, refuseRevision(policy.Revision)
	}
	if err = checkRules(body.Rules); err != nil {
		return nil, err
	}
	policy.mamoriContent, policy.Revision, policy.UpdatedAt = body.mamoriContent, policy.Revision+1, time.Now().UTC()
	return policy, nil
}

func (p *mamoriPolicy) publish(content mamoriContent, by string, revertedFrom int64) mamoriVersion {
	version := mamoriVersion{PolicyID: p.ID, mamoriContent: content, mamoriVersionSummary: mamoriVersionSummary{
		Version: int64(len(p.versions)) + 1, PublishedBy: by, PublishedAt: time.Now().UTC(), RevertedFrom: revertedFrom}}
	p.versions = append(p.versions, version)
	p.PublishedVersion = version.Version
	return version
}

func (m *e2eMamori) publishPolicy(r *http.Request) (any, error) {
	policy, err := m.readPolicy(r)
	if err != nil {
		return nil, err
	}
	var body struct {
		Revision int64 `json:"revision"`
	}
	if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
		return nil, err
	}
	if body.Revision != policy.Revision {
		return nil, refuseRevision(policy.Revision)
	}
	return policy.publish(policy.mamoriContent, readMamoriCaller(r), 0), nil
}

func (m *e2eMamori) revertPolicy(r *http.Request) (any, error) {
	policy, err := m.readPolicy(r)
	if err != nil {
		return nil, err
	}
	var body struct {
		Version          int64 `json:"version"`
		PublishedVersion int64 `json:"published_version"`
	}
	if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
		return nil, err
	}
	if body.PublishedVersion != policy.PublishedVersion {
		return nil, refuseRevision(policy.PublishedVersion)
	}
	if body.Version > int64(len(policy.versions)) {
		return nil, &mamoriRefusal{code: "KUMI-0005", detail: "version not found"}
	}
	return policy.publish(policy.versions[body.Version-1].mamoriContent, readMamoriCaller(r), body.Version), nil
}

func (m *e2eMamori) listPolicyVersions(r *http.Request) (any, error) {
	policy, err := m.readPolicy(r)
	if err != nil {
		return nil, err
	}
	summaries := make([]mamoriVersionSummary, 0, len(policy.versions))
	for _, version := range slices.Backward(policy.versions) {
		summaries = append(summaries, version.mamoriVersionSummary)
	}
	return listOnePage(summaries), nil
}

func (m *e2eMamori) getPolicyVersion(r *http.Request) (any, error) {
	policy, err := m.readPolicy(r)
	if err != nil {
		return nil, err
	}
	for _, version := range policy.versions {
		if strconv.FormatInt(version.Version, 10) == r.PathValue("version") {
			return version, nil
		}
	}
	return nil, &mamoriRefusal{code: "KUMI-0005", detail: "version not found"}
}

func (m *e2eMamori) findContext(name string) *mamoriContext {
	for _, binding := range m.contexts {
		if binding.Context == name {
			return binding
		}
	}
	return nil
}

func (m *e2eMamori) listContexts(*http.Request) (any, error) { return listOnePage(m.contexts), nil }

func (m *e2eMamori) putContext(r *http.Request) (any, error) {
	name := r.PathValue("context")
	var body mamoriContext
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		return nil, err
	}
	if strings.HasPrefix(name, "kura:") {
		return nil, &mamoriRefusal{code: "MAMORI-0006", detail: "a context that starts with kura: belongs to the ledger"}
	}
	binding := m.findContext(name)
	current := int64(0)
	if binding != nil {
		current = binding.Revision
	}
	policy := m.findPolicy(body.PolicyID)
	switch {
	case body.Revision != current:
		return nil, refuseRevision(current)
	case policy == nil:
		return nil, &mamoriRefusal{code: "MAMORI-0004", detail: "the policy does not exist"}
	case policy.PublishedVersion == 0:
		return nil, &mamoriRefusal{code: "MAMORI-0005", detail: "the policy was never published"}
	}
	if binding == nil {
		binding = &mamoriContext{Context: name}
		m.contexts = append(m.contexts, binding)
	}
	binding.PolicyID, binding.Mode, binding.Revision, binding.UpdatedAt = body.PolicyID, body.Mode, current+1, time.Now().UTC()
	return binding, nil
}

// decide keeps the decision of an app's request in a context, with the version and the mode in force there, and answers
// its id.
func (m *e2eMamori) decide(t *testing.T, ask mamoriAsk) string {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	binding := m.findContext(ask.context)
	if binding == nil {
		t.Fatalf("no policy decides for %s", ask.context)
	}
	policy := m.findPolicy(binding.PolicyID)
	now := time.Now().UTC()
	reserved, settled := now.Add(15*time.Minute), now
	answer := time.Duration(policy.versions[policy.PublishedVersion-1].ReviewExpiresIn) * time.Second
	deadline := now.Add(answer)
	record := mamoriDecisionRecord{ID: ids.NewV7().String(), Context: ask.context, Operation: "transfer", Asset: "BRL",
		Amount: strconv.FormatInt(ask.amount, 10), Status: "reserved", Attempt: 1, Outcome: "allow", Verdict: ask.verdict,
		Mode: binding.Mode, Policy: map[string]any{"id": policy.ID, "version": policy.PublishedVersion},
		Findings: append([]mamoriFinding{}, ask.findings...), ClientID: "gateway", IdempotencyKey: ids.NewV7().String(),
		CreatedAt: now, DecidedAt: now, ExpiresAt: &reserved}
	if binding.Mode == "enforce" {
		record.Outcome = ask.verdict
		switch ask.verdict {
		case "review":
			record.Status, record.ExpiresAt = "in_review", &deadline
		case "deny":
			record.Status, record.ExpiresAt, record.SettledAt = "denied", nil, &settled
		}
	}
	request := map[string]any{"source": map[string]any{"account": "acc-1"}, "metadata": map[string]string{"channel": "app"}}
	if ask.initiator != "" {
		request["initiator"] = map[string]any{"id": ask.initiator}
	}
	m.decisions = append(m.decisions, &mamoriDecision{mamoriReviewedDecision: mamoriReviewedDecision{mamoriDecisionRecord: record},
		Request: request, ask: ask})
	return record.ID
}

// askAgain is the app asking again with the same key, which makes another attempt the current one.
func (m *e2eMamori) askAgain(t *testing.T, id string) {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	decision := m.findDecision(id)
	if decision == nil {
		t.Fatalf("no decision %s", id)
	}
	decision.Attempt++
	decision.DecidedAt = time.Now().UTC()
}

func (m *e2eMamori) findDecision(id string) *mamoriDecision {
	for _, decision := range m.decisions {
		if decision.ID == id {
			return decision
		}
	}
	return nil
}

func (m *e2eMamori) listDecisions(r *http.Request) (any, error) {
	context, verdict := r.URL.Query().Get("context"), r.URL.Query().Get("verdict")
	records := make([]mamoriDecisionRecord, 0, len(m.decisions))
	for _, decision := range slices.Backward(m.decisions) {
		if (context == "" || decision.Context == context) && (verdict == "" || decision.Verdict == verdict) {
			records = append(records, decision.mamoriDecisionRecord)
		}
	}
	return listOnePage(records), nil
}

func (m *e2eMamori) listReviews(r *http.Request) (any, error) {
	context := r.URL.Query().Get("context")
	records := make([]mamoriDecisionRecord, 0, len(m.decisions))
	for _, decision := range m.decisions {
		if decision.Status == "in_review" && (context == "" || decision.Context == context) {
			records = append(records, decision.mamoriDecisionRecord)
		}
	}
	return listOnePage(records), nil
}

func (m *e2eMamori) readDecision(r *http.Request) (*mamoriDecision, error) {
	if decision := m.findDecision(r.PathValue("decision_id")); decision != nil {
		return decision, nil
	}
	return nil, &mamoriRefusal{code: "KUMI-0005", detail: "decision not found"}
}

func (m *e2eMamori) getDecision(r *http.Request) (any, error) { return m.readDecision(r) }

func (m *e2eMamori) approveReview(r *http.Request) (any, error) { return m.answerReview(r, "approved") }

func (m *e2eMamori) refuseReview(r *http.Request) (any, error) { return m.answerReview(r, "refused") }

// answerReview refuses in the order Mamori does: another attempt, a closed review, who started it and the limit. Only
// an approval meets the last two.
func (m *e2eMamori) answerReview(r *http.Request, resolution string) (any, error) {
	decision, err := m.readDecision(r)
	if err != nil {
		return nil, err
	}
	var body struct {
		Attempt int64  `json:"attempt"`
		Reason  string `json:"reason"`
	}
	if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
		return nil, err
	}
	approved, by, now := resolution == "approved", readMamoriCaller(r), time.Now().UTC()
	switch {
	case body.Attempt != decision.Attempt:
		return nil, &mamoriRefusal{code: "MAMORI-0008", detail: fmt.Sprintf("the current attempt is %d", decision.Attempt)}
	case decision.Status != "in_review":
		return nil, &mamoriRefusal{code: "MAMORI-0009", detail: "the decision is " + decision.Status}
	case approved && decision.ask.initiator == by:
		return nil, &mamoriRefusal{code: "MAMORI-0012"}
	case approved && decision.ask.limitDenies:
		return nil, &mamoriRefusal{code: "MAMORI-0011", detail: "a limit that denies has no room"}
	case approved:
		until := now.Add(24 * time.Hour)
		decision.Status, decision.Outcome, decision.ExpiresAt = "reserved", "allow", &until
	default:
		decision.Status, decision.Outcome, decision.ExpiresAt, decision.SettledAt = "denied", "deny", nil, &now
	}
	decision.Review = &mamoriReview{Resolution: resolution, Reason: body.Reason, ReviewedBy: by, ReviewedAt: now}
	return decision.mamoriReviewedDecision, nil
}

func (s *mamoriSimulation) isOpen() bool { return s.Status == "pending" || s.Status == "running" }

func (m *e2eMamori) listSimulations(r *http.Request) (any, error) {
	policyID := r.URL.Query().Get("policy_id")
	summaries := make([]mamoriSimulationSummary, 0, len(m.simulations))
	for _, simulation := range slices.Backward(m.simulations) {
		if policyID == "" || simulation.Policy["id"] == policyID {
			summaries = append(summaries, simulation.mamoriSimulationSummary)
		}
	}
	return listOnePage(summaries), nil
}

func (m *e2eMamori) createSimulation(r *http.Request) (any, error) {
	var body struct {
		PolicyID string     `json:"policy_id"`
		Revision int64      `json:"revision"`
		Context  string     `json:"context"`
		Mode     string     `json:"mode"`
		From     time.Time  `json:"from"`
		To       *time.Time `json:"to"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		return nil, err
	}
	policy := m.findPolicy(body.PolicyID)
	switch {
	case policy == nil:
		return nil, &mamoriRefusal{code: "MAMORI-0004", detail: "the policy does not exist"}
	case body.Revision != policy.Revision:
		return nil, refuseRevision(policy.Revision)
	case slices.ContainsFunc(m.simulations, (*mamoriSimulation).isOpen):
		return nil, &mamoriRefusal{code: "MAMORI-0013", detail: "another simulation is open"}
	}
	now := time.Now().UTC()
	if body.To == nil {
		body.To = &now
	}
	simulation := &mamoriSimulation{mamoriSimulationSummary: mamoriSimulationSummary{ID: ids.NewV7().String(),
		Policy: map[string]any{"id": policy.ID, "revision": policy.Revision}, Context: body.Context, Mode: body.Mode,
		From: body.From, To: *body.To, Status: "pending", RequestedBy: readMamoriCaller(r), CreatedAt: now}}
	m.simulations = append(m.simulations, simulation)
	return simulation, nil
}

// getSimulation moves an open simulation one step on each read, so its page is seen in every state: it starts, goes
// through half of the decisions and ends with the report the test set.
func (m *e2eMamori) getSimulation(r *http.Request) (any, error) {
	for _, simulation := range m.simulations {
		if simulation.ID != r.PathValue("simulation_id") {
			continue
		}
		answer := *simulation
		switch simulation.Status {
		case "pending":
			simulation.Status, simulation.Evaluated = "running", 1
		case "running":
			now := time.Now().UTC()
			simulation.Status, simulation.Evaluated = "done", int64(len(m.decisions))
			simulation.FinishedAt, simulation.Report = &now, m.report
		}
		return answer, nil
	}
	return nil, &mamoriRefusal{code: "KUMI-0005", detail: "simulation not found"}
}

// openSimulation leaves a simulation of another policy open, as an app of the organization may.
func (m *e2eMamori) openSimulation() {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now().UTC()
	m.simulations = append(m.simulations, &mamoriSimulation{mamoriSimulationSummary: mamoriSimulationSummary{
		ID: ids.NewV7().String(), Policy: map[string]any{"id": ids.NewV7().String(), "revision": 1}, Context: "boleto", Mode: "enforce",
		From: now.Add(-24 * time.Hour), To: now, Status: "pending", RequestedBy: "gateway", CreatedAt: now}})
}

func (m *e2eMamori) setReport(report map[string]any) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.report = report
}

// setDown takes the stand-in out, or brings it back.
func (m *e2eMamori) setDown(down bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.down = down
}

// readPolicies answers a copy of the policies, and readDecisionOf of one decision, as Mamori has them now.
func (m *e2eMamori) readPolicies() []mamoriPolicy {
	m.mu.Lock()
	defer m.mu.Unlock()
	policies := make([]mamoriPolicy, 0, len(m.policies))
	for _, policy := range m.policies {
		policies = append(policies, *policy)
	}
	return policies
}

func (m *e2eMamori) readDecisionOf(t *testing.T, id string) mamoriDecision {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	decision := m.findDecision(id)
	if decision == nil {
		t.Fatalf("no decision %s", id)
	}
	return *decision
}

func (m *e2eMamori) countSimulations() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.simulations)
}
