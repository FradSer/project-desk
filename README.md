<img align="right" src="resources/icon.png" alt="" width="80" height="80">

# Project Desk

Manage [GitHub Projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects) on macOS. Filter issues in a table, move cards on a board and plan dates on a roadmap. Project Desk runs locally with [MyGo](https://github.com/egoist/mygo), Go, React and [Primer](https://primer.style/).

[Download the Apple-notarized DMG](https://github.com/FradSer/project-desk/releases/latest) for Apple silicon and Intel Macs running macOS 13.3 or later. Open the disk image and drag **Project Desk** to **Applications**.

If macOS could not verify an earlier download, replace that copy with the app from the latest disk image. You can also [build from source](#build-from-source).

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

For an existing CLI session, use `gh auth refresh -h github.com -s read:project` for reading or `gh auth refresh -h github.com -s project` for editing. Private repositories and issue changes require corresponding repository access. GitHub enforces organization permissions and SSO. The GitHub page has its own sign-in and no access to the desktop bridge.

In the desktop app, click a GitHub URL or the GitHub icon on an item to open the original page over the project. GitHub handles file diffs, highlighted lines and review threads. Use the arrows to navigate, the external link icon to open the page in your browser, or **×** to return to your draft. Plain references such as `#102` open the item in a sidebar. The browser sample opens GitHub URLs in a new tab.

**Changes to a connected project's items, fields, comments and settings go to GitHub.** Save view applies the supported shared view settings. Use the local sample to experiment.

## Ask AI

Ask a question in plain language. The agent chooses GitHub Projects tools, follows relationships and loads [ghpm workflows](#try-ghpm-in-orbit) as needed. You review every proposed edit. [@Boe-1115](https://github.com/Boe-1115) contributed the original assistant in [PR #3](https://github.com/FradSer/project-desk/pull/3). Project Desk v0.2.0 includes [all five original commits](https://github.com/FradSer/project-desk/pull/3/commits).

Choose the **Ask AI** speech bubble at the bottom right or press **⌘ J**. Hover over an icon to see its action. Connect a provider in [**AI settings**](docs/ai-settings.png). The floating chat keeps your project usable. **Expand chat** gives the conversation the full window.

| Provider | Setup |
| --- | --- |
| **OpenAI** | Choose a model and enter an OpenAI API key. Uses the [Responses API](https://developers.openai.com/api/docs/guides/migrate-to-responses). |
| **Anthropic** | Choose a Claude model and enter an Anthropic API key. Uses the [Messages API](https://platform.claude.com/docs/en/api/messages/create). |
| **Custom** | Enter the base URL and model ID for a streaming OpenAI-compatible Chat Completions server. Local servers can use HTTP on loopback, such as `http://127.0.0.1:8080/v1`, and can omit the key. |

Choose **Other model ID…** if your OpenAI or Anthropic model is missing from the list. To switch models, open **Chat options → AI settings**. Changing providers clears the key. Earlier Chat Completions settings open under **Custom**. Turn off project tools for a model without function calling. The browser sample also requires CORS.

### Investigate a project

1. Open **Unassigned** in Orbit, leave the rows unselected and ask “Which urgent issue is in progress? Who owns it, and what should I test first?” Expand the steps above the answer to see what the agent checked. It can find **#106** and follow its link to **#117** even though both are outside this view.
2. Switch to **Board** and ask “Lower the priority of that issue by one level. Leave the pull request alone.” The agent must look up the target again. Review the proposed change from **Urgent** to **High** and cancel to keep the sample intact.
3. Try “Move #102 to In Progress and set its priority to Urgent.” Open **Review 2 changes** to check the target and each old and new value. **Apply locally** edits Orbit. **Apply to GitHub** rechecks the connected project before running the approved GraphQL mutations. One batch can include up to 20 single-select, date, number or iteration changes and new project drafts. Multi-step writes can partially succeed.

![Ask AI showing proposed status and priority changes for Orbit issue 102 before approval](docs/ask-ai.png)

### Choose what the model can read

- **Project** is the default with project tools enabled. The first request includes the conversation, project and view names, instructions and tool definitions. The model can inspect fields, options, iterations, views and update dates, search active items across repositories, follow in-project links and count all matches. Archived and inaccessible items are excluded. Searches use the loaded project. On GitHub the agent can refresh it once before looking up items.
- **Text access** lasts for one question. Open the project name in the composer to allow searching descriptions and reading saved descriptions, comments, README and status updates. GitHub comments are fetched on demand. The model can quote this material in its answer.
- **Focused questions** use the rows you select or the item you open. Turn off **Search across all project views** to use just the current view. These scopes also work without tool calling. The composer previews the shared data and shows how many items fit in 24,000 characters.

Pick a suggestion, type `/` for skills, or enter a question. **⌘ J** quotes selected project or discussion text in the draft. The paperclip adds a text file as an editable quote. Review the combined prompt (up to 4,000 characters) and press **Enter** to send or **Shift Enter** for a new line. A project question can use up to eight model requests, 16 read calls and 32,000 characters of tool results. **Stop** cancels the run.

In Orbit, open **#102**, start a comment, then choose **Ask AI**. Ask “How should I test #102?” Hover over **#102** in the answer or focus it and press **Space**. The preview shows the saved notes or a local description excerpt. **Quote in chat** adds the reference and title to your draft without sending it. On a board, use the eye icon on a card to preview it.

Click **#102** or choose **Open #102** to open the item above the chat. **Esc** dismisses the preview first, then goes back one panel at a time. Return to the answer and then to your original comment.

Each panel can expand to fill the window. Switching chats in a panel leaves the conversation underneath it in place.

**AI summary** appears above each nonempty issue, pull request or draft description. **Local extract** stays on this device. Choose **Summarize** to send the saved title and up to 24,000 characters of the description to your model. The summary stays in memory, separate from chats, comments and project tools. You can enable automatic summaries in **AI settings**. Changing the provider, address or model turns them off.

Press **⌘ J** in an issue or pull request to ask about that item alone. Click its number in the composer to preview the data. **Include description** shares the saved description. If the description changes, select it again to share the new text. Opening a related issue leaves the shared data and table selection unchanged. Choose **Chat options → Project chat** to return to the project or selected rows.

Switch views or change a filter and keep asking in the same chat. Your draft stays in place. Follow-ups keep the questions and answers. Raw tool results and item handles stay with the question that requested them. Project proposals keep their original targets across views. Replies continue while the panel is closed.

Choose **+** next to **Chat history** to start a new chat. The bottom tabs keep their order, show activity and flag unread replies. Click the active tab to minimize the chat. **×** closes its tab. **Chat history** lets you search and reopen conversations or unsent drafts.

Switch tabs, open history or minimize a chat and return to the paragraph you were reading and the selection in your draft. Scroll up during a reply to pause automatic scrolling. Choose **Jump to latest** to follow the reply again. These positions stay in memory while the project is open.

Choose **Chat options → Delete chat** or the trash icon in history to delete a conversation. Confirmation stops any active reply and removes the chat from this device.

**More reply actions → Review status update** opens a draft for editing. In an item chat, use **Draft comment** and **Review comment** to prepare a reply. It stays in the editor until you post it. Read-only projects offer questions and summaries.

Chats stay separate by project, viewer and item. If the provider, endpoint, model or permissions change, restore the original settings or choose **Use draft in new chat** to move only your unsent question.

[Pi Durable](https://pi.dev/durable) keeps chats in memory by default. Enabling local history saves conversations and tool results on this device, scoped to the project and viewer. Only one browser window can use saved history at a time. Turning history off deletes saved chats. Unsaved edits stay out of project tools. Your API key stays in memory until you disconnect or quit. The app keeps its GitHub credential separate from model requests.

The bundled [project management skill](skills/github-projects/SKILL.md) draws on [GitHub Projects guidance](https://github.com/github/awesome-copilot/blob/main/skills/github-issues/references/projects.md) and the PM Skills workflows for [prioritization](https://github.com/phuryn/pm-skills/blob/main/pm-product-discovery/skills/prioritize-features/SKILL.md) and [sprint planning](https://github.com/phuryn/pm-skills/blob/main/pm-execution/skills/sprint-plan/SKILL.md).

### Try ghpm in Orbit

[Watch the 28-second walkthrough](https://github.com/user-attachments/assets/71aaa8b5-fe09-4806-a35d-8855dc104fd2). It uses Orbit and simulated model replies. After a workload check and a recommendation, cancel the proposed edit to keep `#102` in **Todo**. Reopen the review and choose **Apply locally** to move it to **In Progress**.

Open **Skills** or type `/` in chat. Use **Skills → Save prompt as skill** to save a prompt locally for this project. To try the first three commands without a provider, choose **Use local skills without a model** in AI settings.

| Command | What happens |
| --- | --- |
| `/ghpm-init` | Inspect project fields, access and saved views on this device. |
| `/ghpm-status` | Count work by status and assignee in the current scope. Select rows first to narrow the report. |
| `/ghpm-view priority:High` | Preview a local filter and choose **Apply filter**. Use `/ghpm-view Board` to open a saved view. |
| `/ghpm-suggest A task for Alex` | Ask the model to find suitable work. Open the referenced item to check its reasoning. |
| `/ghpm-work #102` | Draft a plan and review it in the issue's comment editor. |
| `/ghpm-issue Support offline resume` | Review the proposed title and description, then choose a repository or save a project draft. |

Project Desk bundles [ghpm](https://github.com/jackchuka/ghpm/tree/d2f4686f6673400906c86d79afa12515d9748e14/skills), its [shared references](resources/ghpm/skills/ghpm-shared) and [MIT license](resources/ghpm/LICENSE). The agent can load guidance from these six workflows during an ordinary conversation. Explicit planning commands can use the same read tools. None of these commands can execute shell commands or apply edits.

## Work with items

- Open a saved view or add a table, board or roadmap from **New view**.
- Filter with expressions such as `is:open no:assignee`, `label:bug` and `assignee:@me`. Use **View** to change columns, grouping, sorting and slicing.
- Use the last table row for drafts or paste an issue or pull request URL. The plus menu also creates repository issues. Open an item to edit Markdown, comment, manage sub-issues or convert a draft.
- Drag cards between columns and swimlanes. Drag a roadmap bar to move both dates or an edge to change one date. Select date or iteration fields in the roadmap controls.
- Select rows by number for bulk edits and archiving. Use **Archived items** to restore them. The project menu exports the current view as TSV.
- Open **Project details** for the description, README and status history. Choose **View more options → Add status update** to post an update.
- Use the avatar menu for theme, refresh and account settings.

| Shortcut | Action |
| --- | --- |
| ⌘ O / ⌘ K | Open a project / find an item or view |
| ⌘ J | Toggle Ask AI or quote selected text or a preview in a draft |
| Space / Enter | Preview a focused reference / open its item |
| Esc | Dismiss the preview or go back one panel |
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

Use Go 1.27.5, Bun 1.4 and a Mac with Xcode 27 for a universal build. Earlier versions of Xcode can fail to compile the glass icon, leaving only the flat fallback. Run these commands in the directory containing `mygo.json`.

```sh
bun install --frozen-lockfile
bun run check
go vet ./...
go tool mygo build -platform darwin/universal
```

The app and disk image are in `build/darwin-universal/`. MyGo uses ad hoc signing by default.

The [build workflow](.github/workflows/build.yml) tests the universal app and its source archive without Apple credentials. Release builds use a separate signing service. To verify a release download, put the DMG and `SHA256SUMS` in the same directory and run `shasum -a 256 -c SHA256SUMS`.

Use `bun run dev` for desktop development. The checks regenerate the typed Go bindings, type-check the frontend and run offline Go and Bun tests.

The app icon adapts GitHub's Projects Octicon. Open [AppIcon.icon](artwork/AppIcon.icon) in [Icon Composer](https://developer.apple.com/icon-composer/) to edit the board, columns, glass lens and highlights. See [third-party notices](resources/Third-Party%20Notices.txt).
