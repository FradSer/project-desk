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

## Ask AI

Ask about your current view and review proposed edits before applying them. [@Boe-1115](https://github.com/Boe-1115) contributed the original assistant in [PR #3](https://github.com/FradSer/project-desk/pull/3). Project Desk v0.2.0 includes [all five original commits](https://github.com/FradSer/project-desk/pull/3/commits).

Click the chat button in the lower-right corner or press **⌘ J**. Choose a provider in [**AI settings**](docs/ai-settings.png).

| Provider | Setup |
| --- | --- |
| **OpenAI** | Choose a model and enter an OpenAI API key. Uses the [Responses API](https://developers.openai.com/api/docs/guides/migrate-to-responses). |
| **Anthropic** | Choose a Claude model and enter an Anthropic API key. Uses the [Messages API](https://platform.claude.com/docs/en/api/messages/create). |
| **Custom** | Enter the base URL and model ID for a streaming OpenAI-compatible Chat Completions server. Local servers can use HTTP on loopback, such as `http://127.0.0.1:8080/v1`, and can omit the key. |

Choose **Other model ID…** if your OpenAI or Anthropic model is missing from the list. Click the model name below the chat box to switch. Changing providers clears the key. Earlier Chat Completions settings open under **Custom**. Turn off project tools for a model without function calling. The browser sample also requires CORS.

1. Filter a view or select rows by number. Expand the view name in chat to preview the data sent to your provider when you ask. Large views are limited to 24,000 characters and show how many items fit.
2. Type `/` for skills, or try “Which issues should we prioritize for the next sprint?” Press **Enter** to send or **Shift Enter** for a new line. Use **Skills** to save a reusable prompt locally for this project.
3. In Orbit, try “Move #102 to In Progress and set its priority to Urgent.” Open **Review 2 changes** to check the target and each old and new value. **Apply locally** edits Orbit. **Apply to GitHub** rechecks the connected project and runs the approved GraphQL mutations. A batch can contain up to 20 changes to visible single-select, date, number or iteration fields and new project drafts. Multi-step writes can partially succeed.

![Ask AI showing proposed status and priority changes for Orbit issue 102 before approval](docs/ask-ai.png)

Minimize the chat while a reply streams, start another chat with **+**, or return through **Chat history**. Open referenced items from an answer or use **Review status update** to edit a draft before publishing. Select one issue or pull request to use **Draft comment** and **Review comment**. The comment stays in the existing editor until you post it. Read-only projects offer questions and summaries.

[Pi Durable](https://pi.dev/durable) keeps chats in memory by default. Local history is opt-in and scoped to the project and viewer. Only one browser window can use saved history at a time. If the view, selected items, permissions or model settings change, the previous chat opens for reading only. Restore the original context to continue, or start a new chat with the current items. Turning history off deletes saved chats on this device. Your API key stays in memory until you disconnect or quit. The app keeps its GitHub credential separate from model requests.

The bundled [project management skill](skills/github-projects/SKILL.md) draws on [GitHub Projects guidance](https://github.com/github/awesome-copilot/blob/main/skills/github-issues/references/projects.md) and the PM Skills workflows for [prioritization](https://github.com/phuryn/pm-skills/blob/main/pm-product-discovery/skills/prioritize-features/SKILL.md) and [sprint planning](https://github.com/phuryn/pm-skills/blob/main/pm-execution/skills/sprint-plan/SKILL.md).

### Try ghpm in Orbit

[Watch the 28-second walkthrough](https://github.com/user-attachments/assets/71aaa8b5-fe09-4806-a35d-8855dc104fd2). It uses Orbit and simulated model replies. After a workload check and a recommendation, cancel the proposed edit to keep `#102` in **Todo**. Reopen the review and choose **Apply locally** to move it to **In Progress**.

Open **Skills** or type `/` in chat. To try the first three commands without a provider, choose **Use local skills without a model** in AI settings.

| Command | What happens |
| --- | --- |
| `/ghpm-init` | Inspect project fields, access and saved views on this device. |
| `/ghpm-status` | Count visible work by status and assignee. Select rows first to narrow the report. |
| `/ghpm-view priority:High` | Preview a local filter and choose **Apply filter**. Use `/ghpm-view Board` to open a saved view. |
| `/ghpm-suggest A task for Alex` | Ask the model to recommend work from the shared rows. Open the referenced item to check its reasoning. |
| `/ghpm-work #102` | Draft a plan and review it in the issue's comment editor. |
| `/ghpm-issue Support offline resume` | Review the proposed title and description, then choose a repository or save a project draft. |

Project Desk bundles [ghpm](https://github.com/jackchuka/ghpm/tree/d2f4686f6673400906c86d79afa12515d9748e14/skills), its [shared references](resources/ghpm/skills/ghpm-shared) and [MIT license](resources/ghpm/LICENSE). Local reports include all visible items in scope. Model requests use the previewed rows, conversation and planning instructions. These six commands never run shell commands or write to GitHub on their own.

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
| ⌘ J | Open or minimize Ask AI |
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
