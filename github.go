package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
)

type Desktop struct {
	mu         sync.RWMutex
	session    string
	aiEndpoint string
	aiKey      string
	transport  http.RoundTripper
}

// UseToken changes only the in-memory credential. An empty string restores
// the environment or GitHub CLI credential. No token is returned to the page.
func (d *Desktop) UseToken(value string) error {
	value = strings.TrimSpace(value)
	if strings.ContainsAny(value, " \r\n\t") || len(value) > 2048 {
		return errors.New("Invalid token format")
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.session = value
	return nil
}

func (d *Desktop) credential(ctx context.Context) (string, error) {
	d.mu.RLock()
	token := d.session
	d.mu.RUnlock()
	if token != "" {
		return token, nil
	}
	for _, key := range []string{"GH_TOKEN", "GITHUB_TOKEN"} {
		if v := strings.TrimSpace(os.Getenv(key)); v != "" {
			return v, nil
		}
	}
	// Finder doesn't inherit the shell PATH on macOS.
	for _, path := range []string{"gh", "/opt/homebrew/bin/gh", "/usr/local/bin/gh"} {
		bin, err := exec.LookPath(path)
		if err != nil {
			continue
		}
		b, err := exec.CommandContext(ctx, bin, "auth", "token", "--hostname", "github.com").Output()
		if err == nil && len(bytes.TrimSpace(b)) > 0 {
			return strings.TrimSpace(string(b)), nil
		}
		break
	}
	return "", errors.New("GitHub sign-in needed. Use a session token or sign in with gh auth login -h github.com -s project.")
}

type Result struct {
	Body   string `json:"body"`
	Access string `json:"access"`
}

func scope(h http.Header) string {
	if h.Values("X-OAuth-Scopes") == nil {
		return "unknown"
	} // e.g. fine-grained tokens
	access := "none"
	for s := range strings.SplitSeq(h.Get("X-OAuth-Scopes"), ",") {
		switch strings.TrimSpace(s) {
		case "project":
			return "write"
		case "read:project":
			access = "read"
		}
	}
	return access
}

// GraphQL binds to one API endpoint. The webview never receives a CLI token,
// HTTP headers or arbitrary network access.
func (d *Desktop) GraphQL(ctx context.Context, payload string) (Result, error) {
	var request struct{ Query string }
	if len(payload) > 4<<20 || json.Unmarshal([]byte(payload), &request) != nil || strings.TrimSpace(request.Query) == "" {
		return Result{}, errors.New("Invalid GraphQL request")
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	token, err := d.credential(ctx)
	if err != nil {
		return Result{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.github.com/graphql", strings.NewReader(payload))
	if err != nil {
		return Result{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("User-Agent", "Project-Desk (MyGo)")
	client := http.Client{Transport: d.transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(req)
	if err != nil {
		return Result{}, fmt.Errorf("GitHub request failed: %w", err)
	}
	defer response.Body.Close()
	const limit = 32 << 20
	body, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
	if err != nil {
		return Result{}, err
	}
	if len(body) > limit {
		return Result{}, errors.New("GitHub response exceeds 32 MB")
	}
	if response.StatusCode == http.StatusUnauthorized {
		return Result{}, errors.New("GitHub rejected this credential. Check your token or sign in with gh.")
	}
	if response.StatusCode != http.StatusOK {
		var apiErr struct{ Message string }
		json.Unmarshal(body, &apiErr)
		return Result{}, fmt.Errorf("GitHub HTTP %d: %s", response.StatusCode, apiErr.Message)
	}
	return Result{Body: string(body), Access: scope(response.Header)}, nil
}
