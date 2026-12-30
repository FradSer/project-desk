package main

import (
	"context"
	"errors"
	"log"
	"net/url"
	"os"
	"strings"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/fetch"
)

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
		w.Page().OnWillNavigate(func(e *mygo.NavigateEvent) {
			if localPage(e.URL, mygo.IsDev()) {
				return
			}
			e.PreventDefault()
			if e.UserInitiated && secureURL(e.URL) {
				go mygo.Shell.OpenExternal(e.URL)
			}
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

// GitHub opens the original site in an isolated, unprivileged page. It is
// useful for server-managed workflows and settings that have no API.
func (d *Desktop) GitHub(raw string) error {
	if !strings.HasPrefix(raw, "https://github.com/") || !secureURL(raw) {
		return errors.New("Expected a github.com URL")
	}
	w := mygo.NewWindow(mygo.WindowOptions{Title: "GitHub · Project Desk", URL: raw, Width: 1320, Height: 850,
		Page: mygo.PageOptions{Untrusted: true, SwipeNavigation: true}})
	w.Page().OnWillNavigate(func(e *mygo.NavigateEvent) {
		if strings.HasPrefix(e.URL, "https://github.com/") {
			return
		}
		e.PreventDefault()
		if e.UserInitiated && secureURL(e.URL) {
			go mygo.Shell.OpenExternal(e.URL)
		}
	})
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
