package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/fetch"
	"github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// Desktop keeps GitHub and model credentials in memory, outside the webview.
type Desktop struct {
	mu         sync.RWMutex
	session    string
	aiEndpoint string
	aiKey      string
	transport  http.RoundTripper
}

// Keep authenticated requests on the endpoint the user selected.
func noRedirect(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

func main() {
	app := mygo.App
	app.SetName("Project Desk")
	desktop := &Desktop{}
	mygo.Bind(desktop)
	mygo.Use(fetch.New(desktop.aiFetch()))
	app.WhenReady(func() {
		w := mygo.NewWindow(mygo.WindowOptions{
			Title: "Project Desk", StateKey: "project", Width: 1420, Height: 905, MinWidth: 750, MinHeight: 520,
			TitleBarStyle: mygo.TitleBarHidden, TitleBarHeight: 56, BackgroundColor: "#0d1117", URL: "/",
		})
		// Keep the privileged local page on its own origin.
		guardNavigation(w.Page(), func(raw string) bool { return localPage(raw, mygo.IsDev()) }, func(raw string) error {
			return githubSheet(w, raw)
		})
	})
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

func localPage(raw string, dev bool) bool {
	return strings.HasPrefix(raw, "mygo://localhost/") ||
		strings.HasPrefix(raw, "http://mygo.localhost/") ||
		dev && strings.HasPrefix(raw, "http://127.0.0.1:5189/")
}

func secureURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.User == nil && u.Scheme == "https" && u.Hostname() != ""
}

func githubPage(raw string) bool {
	return strings.HasPrefix(raw, "https://github.com/") && secureURL(raw)
}

func followLink(raw string, clicked bool, openGitHub func(string) error) {
	if !clicked {
		return
	}
	if githubPage(raw) {
		if err := openGitHub(raw); err != nil {
			log.Print("Could not open GitHub link")
		}
	} else if secureURL(raw) {
		go mygo.Shell.OpenExternal(raw)
	}
}

// A page can navigate within its own site. Never give popups a window.opener
// or let scripts send the user to the browser without a click.
func guardNavigation(page *mygo.Page, allowed func(string) bool, openGitHub func(string) error) {
	page.OnWillNavigate(func(e *mygo.NavigateEvent) {
		if !allowed(e.URL) {
			e.PreventDefault()
			followLink(e.URL, e.UserInitiated, openGitHub)
		}
	})
	page.SetWindowOpenHandler(func(req mygo.WindowOpenRequest) *mygo.WindowOptions {
		followLink(req.URL, req.UserInitiated, openGitHub)
		return nil
	})
}

func (d *Desktop) GitHub(ctx context.Context, raw string) error {
	if !githubPage(raw) {
		return errors.New("Expected a github.com URL")
	}
	parent := mygo.CallerWindow(ctx)
	if parent == nil {
		return errors.New("GitHub needs a project window")
	}
	var err error
	mygo.RunOnMain(func() { err = githubSheet(parent, raw) })
	return err
}

func githubToolbar(page *mygo.Page, raw string, done func()) {
	ui.Shortcut(0, ui.KeyEscape, done)
	ui.Shortcut(ui.Cmd, ui.KeyW, done)
	button := func(label string, icon *ui.SVG, click func()) {
		ui.Button("").Label(label).Tooltip(label).OnClick(click).
			Style(style.Width(32), style.Height(32), style.Padding(8)).
			Children(func() { ui.Icon(icon).Style(style.Width(16), style.Height(16)) })
	}
	ui.Toolbar(func() {
		button("Back", arrowLeftIcon, page.GoBack)
		button("Forward", arrowRightIcon, page.GoForward)
		ui.Spacer()
		button("Open in Browser", linkExternalIcon, func() {
			current := page.URL()
			if !githubPage(current) {
				current = raw
			}
			go mygo.Shell.OpenExternal(current)
		})
		button("Done", closeIcon, done)
	}).Label("GitHub").Style(style.Padding(6, 12))
}

// Keep the controls outside the untrusted page, including during load failures.
func githubSheet(parent *mygo.Window, raw string) error {
	if parent.IsDestroyed() {
		return errors.New("The project window has closed")
	}
	width, height := parent.ContentSize()
	slot := ui.NewSignal[*mygo.WebView](nil)
	w := mygo.NewWindow(mygo.WindowOptions{
		Parent: parent, Modal: true, Hidden: true, Title: "GitHub",
		Width: min(1320, width-48), Height: min(850, height-64),
		Content: ui.View(func() {
			ui.Column().Style(style.Width(style.Fill), style.Height(style.Fill), style.Align(style.Stretch)).Children(func() {
				ui.Dynamic(func() {
					if v := slot.Get(); v != nil {
						githubToolbar(v.Page(), raw, v.Window().Close)
						ui.WebView(v).Style(style.Grow(1))
					}
				})
			})
		}),
	})
	view, err := w.NewWebView(mygo.WebViewOptions{Page: mygo.PageOptions{Untrusted: true, SwipeNavigation: true}})
	if err == nil {
		page := view.Page()
		guardNavigation(page, githubPage, page.LoadURL)
		err = page.LoadURL(raw)
	}
	if err != nil {
		w.Close()
		return err
	}
	slot.Set(view)
	w.Show()
	return nil
}

func (d *Desktop) Copy(text string) {
	mygo.Clipboard.WriteText(text)
}

func (d *Desktop) Export(ctx context.Context, content string) (bool, error) {
	path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{
		Parent: mygo.CallerWindow(ctx), Title: "Export view data", DefaultPath: "project.tsv",
		Filters: []mygo.FileFilter{{Name: "Tab-separated values", Extensions: []string{"tsv"}}},
	})
	if err != nil || path == "" {
		return false, err
	}
	err = os.WriteFile(path, []byte(content), 0600)
	return err == nil, err
}
