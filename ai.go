package main

import (
	"errors"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/egoist/mygo/netproxy"
	"github.com/egoist/mygo/plugins/fetch"
)

const (
	openAIBaseURL        = "https://api.openai.com/v1"
	anthropicBaseURL     = "https://api.anthropic.com"
	anthropicMessagesURL = anthropicBaseURL + "/v1/messages"
)

// ConfigureAI binds a session key to one model endpoint. Three empty strings clear it.
func (d *Desktop) ConfigureAI(provider, baseURL, apiKey string) error {
	var endpoint string
	switch {
	case provider == "" && baseURL == "" && apiKey == "":
		// Disconnect.
	case provider == "openai" && baseURL == openAIBaseURL:
		endpoint = openAIBaseURL + "/responses"
	case provider == "anthropic" && baseURL == anthropicBaseURL:
		endpoint = anthropicMessagesURL
	case provider == "custom":
		u, err := url.Parse(baseURL)
		if err != nil || u.Hostname() == "" || u.User != nil || strings.ContainsAny(baseURL, "?#\\") {
			return errors.New("Enter a base URL without credentials, query or fragment.")
		}
		local := strings.EqualFold(u.Hostname(), "localhost") || net.ParseIP(u.Hostname()).IsLoopback()
		if u.Scheme != "https" && !(u.Scheme == "http" && local) {
			return errors.New("Use HTTPS or a local HTTP server.")
		}
		endpoint = strings.TrimRight(u.String(), "/") + "/chat/completions"
	default:
		return errors.New("Invalid provider or base URL.")
	}
	if endpoint != "" && provider != "custom" && apiKey == "" {
		return errors.New("This provider requires an API key.")
	}
	if len(apiKey) > 4096 || strings.IndexFunc(apiKey, func(r rune) bool { return r < 33 || r > 126 }) >= 0 {
		return errors.New("Invalid API key format.")
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.aiEndpoint, d.aiKey = endpoint, apiKey
	return nil
}

func (d *Desktop) aiFetch() fetch.Options {
	return fetch.Options{
		Client: &http.Client{
			Transport: netproxy.Transport(),
			Timeout:   2 * time.Minute,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		Allow: func(r *http.Request) bool {
			d.mu.RLock()
			defer d.mu.RUnlock()
			if d.aiEndpoint == "" || r.Method != http.MethodPost || r.Host != r.URL.Host || r.URL.String() != d.aiEndpoint {
				return false
			}
			// Only the desktop supplies credentials and headers for the model.
			r.Header = make(http.Header)
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("Accept", "text/event-stream")
			if d.aiEndpoint == anthropicMessagesURL {
				r.Header.Set("X-Api-Key", d.aiKey)
				r.Header.Set("Anthropic-Version", "2023-06-01")
			} else if d.aiKey != "" {
				r.Header.Set("Authorization", "Bearer "+d.aiKey)
			}
			return true
		},
	}
}
