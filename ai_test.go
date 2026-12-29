package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestConfigureAI(t *testing.T) {
	d := &Desktop{}
	for _, base := range []string{
		"https://model.example/v1", "http://localhost:11434/v1", "http://127.0.0.1:8080", "http://[::1]:4000",
	} {
		if err := d.ConfigureAI(base, ""); err != nil {
			t.Errorf("Rejected %s: %v", base, err)
		}
	}
	for _, base := range []string{
		"", "/v1", "https://", "file:///tmp", "http://model.example", "http://localhost.example",
		"https://user:pass@model.example/v1", "https://model.example/v1?token=value", "https://model.example/v1#part",
	} {
		if d.ConfigureAI(base, "test-key") == nil {
			t.Errorf("Accepted invalid URL %q", base)
		}
	}
	for _, key := range []string{"bad\nkey", "bad key", "bad\x00key", strings.Repeat("x", 4097)} {
		if d.ConfigureAI("https://model.example", key) == nil {
			t.Error("Accepted an invalid API key")
		}
	}
}

func TestAIEndpointAndSession(t *testing.T) {
	const base = "https://model.example/proxy/v1"
	const endpoint = base + "/chat/completions"
	d := &Desktop{session: "github-only"}
	allow := d.aiFetch().Allow
	chat := func() *http.Request {
		r, _ := http.NewRequest(http.MethodPost, endpoint, nil)
		r.Header.Set("Authorization", "Bearer page-key")
		r.Header.Set("Cookie", "from-page")
		return r
	}
	if allow(chat()) {
		t.Fatal("Fetch was enabled before configuration")
	}
	if err := d.ConfigureAI(base+"/", "model-only"); err != nil {
		t.Fatal(err)
	}
	for _, target := range []string{
		"https://other.example/proxy/v1/chat/completions", base + "/models", endpoint + "?q=1", endpoint + "/",
	} {
		r, _ := http.NewRequest(http.MethodPost, target, nil)
		if allow(r) {
			t.Errorf("Allowed unexpected target %s", target)
		}
	}
	get, spoof := chat(), chat()
	get.Method = http.MethodGet
	spoof.Host = "other.example"
	if allow(get) || allow(spoof) {
		t.Fatal("Allowed a different method or host")
	}
	r := chat()
	if !allow(r) || r.Header.Get("Authorization") != "Bearer model-only" || r.Header.Get("Cookie") != "" ||
		r.Header.Get("Content-Type") != "application/json" || r.Header.Get("Accept") != "text/event-stream" {
		t.Fatal("Incorrect request headers")
	}
	const local = "http://localhost:1234/v1"
	if err := d.ConfigureAI(local, ""); err != nil {
		t.Fatal(err)
	}
	if allow(chat()) {
		t.Fatal("A previous endpoint remained enabled")
	}
	r, _ = http.NewRequest(http.MethodPost, local+"/chat/completions", nil)
	r.Header.Set("Authorization", "Bearer page-key")
	if !allow(r) || r.Header.Get("Authorization") != "" {
		t.Fatal("A keyless server received credentials")
	}
	if err := d.ConfigureAI("", ""); err != nil || allow(r) || d.aiKey != "" || d.session != "github-only" {
		t.Fatal("Clearing AI must disable fetch and leave GitHub credentials alone")
	}
}

func TestAINoRedirect(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			t.Error("Followed a model redirect")
			return
		}
		if r.Header.Get("Authorization") != "Bearer test-key" {
			t.Error("Model request did not use the configured key")
		}
		http.Redirect(w, r, "/other", http.StatusTemporaryRedirect)
	}))
	defer server.Close()
	d := &Desktop{}
	if err := d.ConfigureAI(server.URL+"/v1", "test-key"); err != nil {
		t.Fatal(err)
	}
	opts := d.aiFetch()
	req, _ := http.NewRequest(http.MethodPost, server.URL+"/v1/chat/completions", strings.NewReader("{}"))
	if !opts.Allow(req) {
		t.Fatal("Rejected a local model request")
	}
	res, err := opts.Client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusTemporaryRedirect {
		t.Fatalf("Expected the original redirect, got %d", res.StatusCode)
	}
}
