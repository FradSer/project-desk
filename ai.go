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

// ConfigureAI binds a session key to one chat endpoint. Two empty strings clear it.
func (d *Desktop) ConfigureAI(baseURL, apiKey string) error {
	var endpoint string
	if baseURL != "" || apiKey != "" {
		u, err := url.Parse(baseURL)
		if err != nil || u.Hostname() == "" || u.User != nil || strings.ContainsAny(baseURL, "?#\\") {
			return errors.New("Enter a base URL without credentials, query or fragment.")
		}
		local := strings.EqualFold(u.Hostname(), "localhost") || net.ParseIP(u.Hostname()).IsLoopback()
		if u.Scheme != "https" && !(u.Scheme == "http" && local) {
			return errors.New("Use HTTPS or a local HTTP server.")
		}
		if len(apiKey) > 4096 || strings.IndexFunc(apiKey, func(r rune) bool { return r < 33 || r > 126 }) >= 0 {
			return errors.New("Invalid API key format.")
		}
		endpoint = strings.TrimRight(u.String(), "/") + "/chat/completions"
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
			if d.aiKey != "" {
				r.Header.Set("Authorization", "Bearer "+d.aiKey)
			}
			return true
		},
	}
}
