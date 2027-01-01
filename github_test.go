package main

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

type transportFn func(*http.Request) (*http.Response, error)

func TestPageDestinations(t *testing.T) {
	const dev = "http://127.0.0.1:5189/"
	if !localPage("mygo://localhost/", false) || localPage(dev, false) || !localPage(dev, true) ||
		localPage("https://github.com/", true) || !githubPage("https://github.com/") || secureURL(dev) {
		t.Fatal("The bundled UI and external pages must stay separate")
	}
	if githubPage(dev) || githubPage("https://docs.github.com/") || !secureURL("https://docs.github.com/") {
		t.Fatal("Links outside github.com belong in the external browser")
	}
}

func TestGitHubSheetLinks(t *testing.T) {
	const code = "https://github.com/example/orbit/pull/12/files?diff=split&w=1#diff-abcR45"
	var opened []string
	open := func(raw string) error {
		opened = append(opened, raw)
		return nil
	}
	followLink(code, false, open)
	followLink("javascript:void(0)", true, open)
	followLink(code, true, open)
	if len(opened) != 1 || opened[0] != code {
		t.Fatalf("Expected only the clicked PR link with its query and fragment, got %q", opened)
	}
	for _, raw := range []string{"http://github.com/", "https://github.com.example.org/", "https://user@github.com/", "https://github.com:8888/"} {
		if githubPage(raw) {
			t.Errorf("Unexpected sheet origin for %q", raw)
		}
	}
	if err := (&Desktop{}).GitHub(context.Background(), code); err == nil {
		t.Error("Opening GitHub without a parent should not create a standalone window")
	}
}

func TestGitHubToolbar(t *testing.T) {
	closed := 0
	view := ui.NewTester(func() {
		githubToolbar(&mygo.Page{}, "https://github.com/", func() { closed++ })
	}, 702, 450)
	defer view.Close()
	if _, ok := view.AccessByRole(ui.RoleToolbar, "GitHub"); !ok {
		t.Error("Missing GitHub navigation toolbar")
	}
	for _, label := range []string{"Back", "Forward", "Open in Browser", "Done"} {
		if _, ok := view.AccessByRole(ui.RoleButton, label); !ok {
			t.Errorf("Missing accessible name for GitHub toolbar button %q", label)
		}
		if box, ok := view.Find(label); !ok || box.W != box.H || box.W < 28 {
			t.Errorf("Expected a square icon button for %q, got %+v", label, box)
		}
	}
	if err := view.Focus("Back"); err != nil {
		t.Fatal(err)
	}
	view.Key(0, ui.KeyRight)
	if !view.Focused("Forward") {
		t.Error("Right arrow should focus the next toolbar button")
	}
	if err := view.Click("Done"); err != nil {
		t.Fatal(err)
	}
	view.Key(0, ui.KeyEscape)
	view.Key(ui.Cmd, ui.KeyW)
	if closed != 3 {
		t.Errorf("Expected Done, Esc and Cmd+W to dismiss the sheet, got %d dismissals", closed)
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
