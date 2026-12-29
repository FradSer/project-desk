package main

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type transportFn func(*http.Request) (*http.Response, error)

func TestPageDestinations(t *testing.T) {
	const dev = "http://127.0.0.1:5189/"
	if !localPage("mygo://localhost/", false) || localPage(dev, false) || !localPage(dev, true) ||
		localPage("https://github.com/", true) || !secureURL("https://github.com/") || secureURL(dev) {
		t.Fatal("The bundled UI and external pages must stay separate")
	}
}

func (f transportFn) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestGraphQL(t *testing.T) {
	const query = `{"query":"query { viewer { login } }","variables":{}}`
	const response = `{"data":{"viewer":{"login":"octo"}}}`
	var wants string
	t.Setenv("GH_TOKEN", "from-environment")
	d := &Desktop{transport: transportFn(func(r *http.Request) (*http.Response, error) {
		body, _ := io.ReadAll(r.Body)
		if r.URL.String() != "https://api.github.com/graphql" || r.Method != "POST" || string(body) != query || r.Header.Get("Authorization") != "Bearer "+wants {
			t.Fatal("Incorrect destination, body, or credential source")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(response)), Header: http.Header{"X-Oauth-Scopes": []string{"repo, read:project"}}}, nil
	})}
	for _, v := range []string{"session-only", ""} {
		if err := d.UseToken(v); err != nil {
			t.Fatal(err)
		}
		wants = v
		if wants == "" {
			wants = "from-environment"
		}
		result, err := d.GraphQL(context.Background(), query)
		if err != nil || result.Body != response || result.Access != "read" {
			t.Fatal("Unexpected GraphQL response", err)
		}
	}
	if err := d.UseToken("bad\nvalue"); err == nil {
		t.Error("accepted a multi-line token")
	}
	if _, err := d.GraphQL(context.Background(), `{"query":""}`); err == nil {
		t.Error("accepted empty query")
	}
}

func TestNoRedirect(t *testing.T) {
	t.Setenv("GH_TOKEN", "private-test-value")
	count := 0
	d := &Desktop{transport: transportFn(func(r *http.Request) (*http.Response, error) {
		count++
		return &http.Response{StatusCode: 307, Header: http.Header{"Location": []string{"https://example.org/"}}, Body: http.NoBody}, nil
	})}
	_, err := d.GraphQL(context.Background(), `{"query":"query {viewer {login}}"}`)
	if count != 1 || err == nil || strings.Contains(err.Error(), "private-test-value") {
		t.Fatal("Expected a safe redirect error")
	}
}
func TestScope(t *testing.T) {
	for input, want := range map[string]string{"repo, read:project": "read", "project,repo": "write", "repo": "none", "admin:project": "none"} {
		h := http.Header{}
		h.Set("X-OAuth-Scopes", input)
		if scope(h) != want {
			t.Errorf("Unexpected access for %s", input)
		}
	}
	if scope(http.Header{}) != "unknown" {
		t.Error("Missing scope header should not lock out GitHub Apps")
	}
}
