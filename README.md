<img align="right" src="resources/icon.png" alt="" width="80" height="80">

# Project Desk

Manage [GitHub Projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects) on macOS. Filter issues in a table, move cards on a board and plan dates on a roadmap. Project Desk runs locally with [MyGo](https://github.com/egoist/mygo), Go, React and [Primer](https://primer.style/).

[Download the latest DMG](https://github.com/FradSer/project-desk/releases/latest) for Apple silicon and Intel Macs running macOS 13.3 or later. Open the disk image and drag **Project Desk** to **Applications**.

The app is signed ad hoc and has no Apple notarization. [Gatekeeper](https://support.apple.com/en-us/102445) may block the download from opening. You can also [build from source](#build-from-source).

## Try Orbit

Orbit is a fictional project that opens on first launch. No GitHub sign-in is required. Follow **Resume a workspace on a second device** (`#102`) across three views.

![Orbit demo showing the high-priority filter, a card moving from Todo to In Progress and an eight-day extension on the roadmap](docs/orbit.gif)

1. In **Overview**, enter `priority:High` in the filter bar to find the issue.
2. In **Board**, drag `#102` from **Todo** to **In Progress**. Both column counts update.
3. In **Roadmap**, drag the right edge of the same issue's bar eight days to the right. The start date stays put.

Edits stay on this device. Choose **Reset local sample** in the top-left menu to discard them and try again.

To run the sample in a browser with [Bun](https://bun.sh/), run the following commands from the repository root and open [localhost](http://127.0.0.1:5189/).

```sh
bun install --frozen-lockfile
bun run dev:web
```

## Connect a GitHub project

Press **⌘ O** in the desktop app and paste a project or saved view URL. You can also enter `owner#number` or type an account name and select **List projects**. Choose **User** for a personal account.

After a successful connection, Project Desk reopens the project on the next launch. Choose **Open local sample** from the navigation menu to return to Orbit.

The app uses a session token, `GH_TOKEN`, `GITHUB_TOKEN`, or the active [GitHub CLI](https://cli.github.com/) account, in that order. The optional token under **Connection settings** lasts until the app quits or you choose **Use default credential**. Project Desk never writes the token to its settings.

For an existing CLI session, use `gh auth refresh -h github.com -s read:project` for reading or `gh auth refresh -h github.com -s project` for editing. Private repositories and issue changes require corresponding repository access. GitHub enforces organization permissions and SSO. The GitHub window has its own sign-in and no access to the desktop bridge.

**Changes to a connected project's items, fields, comments and settings go to GitHub.** Save view applies the supported shared view settings. Use the local sample to experiment.

## Work with items

- Open a saved view or add a table, board or roadmap from **New view**.
- Filter with expressions such as `is:open no:assignee`, `label:bug` and `assignee:@me`. Use **View** to change columns, grouping, sorting and slicing.
- Use the last table row for drafts or paste an issue or pull request URL. The plus menu also creates repository issues. Open an item to edit Markdown, comment, manage sub-issues or convert a draft.
- Drag cards between columns and swimlanes. Drag a roadmap bar to move both dates or an edge to change one date. Select date or iteration fields in the roadmap controls.
- Select rows by number for bulk edits and archiving. Use **Archived items** to restore them. The project menu exports the current view as TSV.
- Use the avatar menu for theme, refresh and account settings. Open project details for the description, README and status history.

| Shortcut | Action |
| --- | --- |
| ⌘ O / ⌘ K | Open a project / find an item or view |
| / | Focus filter |
| Ctrl Space | Add an item |
| Arrow keys / Enter / F2 | Navigate the grid / open / edit |
| Shift Space / Shift click | Toggle a row / select a range |
| ⌘ C | Copy a cell or selected rows |
| ⌘ S / ⌘ R | Save view / refresh project |
| ? | Show shortcuts |

## Sync boundaries

The Go bridge uses [GitHub GraphQL](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects). New items receive a project item ID before field writes. Issue and pull request metadata use their own operations. Multi-step writes can partially succeed. After a warning, refresh and check the result before retrying.

- Name, layout, filter and supported visible fields are shared on GitHub. Column widths, sorting, grouping, slices, hierarchy, tab order, board limits, date axes and custom charts are saved locally per project and viewer.
- If GitHub omits **Type**, enable it from the view's field menu and save the view. Its position stays on this device.
- Choosing a repository for a new issue or draft conversion sets the local default for that project and viewer. You can also change it in project settings.
- The app reads workflow names and enabled states. **Manage on GitHub** opens the selected workflow. Access management, rule editing and authoritative historical charts use GitHub. The local burn-up chart estimates history from current item creation and closing dates.
- Foreground refresh runs every two minutes when enabled, after edits, and on demand. No public webhook receiver is required or included.

## Build from source

Use Go 1.27.5, Bun 1.4 and a Mac with Xcode and Icon Composer for a universal build. Run these commands in the directory containing `mygo.json`.

```sh
bun install --frozen-lockfile
bun run check
go vet ./...
go tool mygo build -platform darwin/universal
```

The app and disk image are in `build/darwin-universal/`. MyGo uses ad hoc signing by default.

Use `bun run dev` for desktop development. The checks regenerate the typed Go bindings, type-check the frontend and run offline Go and Bun tests.

The app icon adapts GitHub's Projects Octicon. Open [AppIcon.icon](artwork/AppIcon.icon) in [Icon Composer](https://developer.apple.com/icon-composer/) to edit the board, columns, glass lens and highlights. See [third-party notices](resources/Third-Party%20Notices.txt).
