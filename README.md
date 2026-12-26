# Big Brother

A VS Code extension done in a few hours to test agentic coding. It arrived from the need to understand the code that the agents write, and have a nicer interface. 
The extension shows your project as a live architecture diagram, so you can follow what coding agents are changing while they work.

It reads your code, draws how the pieces connect, and colors what changed since the last commit:

| Color | Marker | Meaning |
|---|---|---|
| Green | `[+]` | Added |
| Blue | `[~]` | Modified |
| Red | `[-]` | Deleted |

![Architecture view of a small shop: refunds.py is green because it was added, checkout.py and server.py are blue because they changed, and legacy.py is red because it was deleted](media/screenshots/architecture.png)

It works with any agent, and with your own edits, because it only watches files.

## Features

- **Five views**, chosen under **View** and all updated live:
  - **Architecture:** files or folders and how they connect, as a diagram or as a graph you can drag around.
  - **UML classes:** fields, methods, inheritance, and what each class creates, keeps or uses.
  - **Flowchart:** the steps, decisions, loops and errors inside one function or method.
  - **Data flow (DFD):** what data moves between your code, its data stores and outside services.
  - **Structure chart:** which functions call which, from the top down, with what goes in and comes back.
- **Types at a glance.** Files, folders, tests, classes, interfaces, functions and methods each have their own UML-style icon and outline color, with a key at the bottom. Folders stand out with a solid tab and a bold name. A green, blue or red fill always means a change.
- **Follow the arrows.** Click a box to light it up, together with the arrows that start from it. Arrows that have nothing to do with it fade. In busy diagrams, arrows stay faint until you point at a box.
- **See the critical path.** The longest chain of boxes that rely on each other is drawn in orange and numbered. Tests don't count, and boxes that depend on each other in a circle count as one step. It shows structure, not speed or importance. Untick **Critical path** to turn it off.
- **Hide tests.** Tick **Hide tests** to leave out test files and folders in every view except flowcharts.
- **Look inside.** Click the frame around a group of files to open that folder. Double-click a folder box to see its files, then a file to see its classes and functions. **Show methods** goes one level deeper. Double-click a class, function or method to open its code.
- **Real connections.** Imports, inheritance, calls, object creation, events, and HTTP requests matched to the route that handles them, also between TypeScript and Python.
- **Design patterns.** Finds Singleton, Adapter, Factory, Observer/Event, Repository, Dependency Injection and Layered, each with its evidence and a confidence level.
- **Plans.** Draw a new module or pick existing code to change, describe what you need, and hand it to an agent. Big Brother then checks whether the files and connections you asked for exist.
- **Workflows.** Split the work into stages, such as tests, build and verify, each with its own instructions, provider and model. You start every stage yourself.
- **Locked folders.** Cut an agent's access to folders, for example to the tests once they are written. The operating system enforces it, not the prompt.
- **Deleted code.** Open the last committed version of a file that is gone.

## Screenshots

**UML classes:** a new class, and what it is connected to.

![UML class diagram with the new Refunds class in green, the changed Checkout class in blue and the deleted LegacyInvoice class in red](media/screenshots/classes.png)

**Flowchart:** what changed inside one method.

![Flowchart of Checkout.buy, with the new try step and the new timeout handling in green](media/screenshots/flowchart.png)

**Data flow:** what data moves where, including to outside services.

![Data flow diagram from the web client through the server and checkout to the user repository and Stripe](media/screenshots/dataflow.png)

## Supported languages

- TypeScript and JavaScript, including JSX and path aliases
- Python (you do not need Python installed)

HTTP routes are read from Express, FastAPI, Flask, Django and Django REST framework.

## Installation

You need [VS Code](https://code.visualstudio.com/) 1.100 or later and git. Big Brother is not on the VS Code Marketplace, so you install it from a file.

1. Get the latest `big-brother-<version>.vsix`: download it from this repository's **Releases** page, or [build it yourself](#build-the-installable-file).
2. In VS Code, open the Command Palette (**Cmd+Shift+P** on macOS, **Ctrl+Shift+P** on Windows and Linux) and run **Extensions: Install from VSIX...**
3. Choose the file you downloaded.

Or install it from a terminal:

```sh
code --install-extension big-brother-<version>.vsix
```

To update, install the newer file the same way. To remove it, find **Big Brother** in the Extensions view and choose **Uninstall**.

## Getting started

1. Open the project you want to watch. Colors need a git repository with at least one commit.
2. Click the **Big Brother** icon (an eye) in the Activity Bar. You can also open the Command Palette and run **Big Brother: Open Architecture**.
3. Let an agent work on the project, or edit a file and save it, and watch the diagram change.

If the icon or command does nothing or is missing, check that you have trusted the folder. The extension is off in Restricted Mode.

## Planning work for an agent

1. In **Graph**, choose **New module**, click where it should go, and give it a name and folder. For existing code, click it and choose **Describe a change**.
2. Hover over a dot and drag from the purple handle to another dot. The arrow means "this uses that".
3. Describe what you need in the text file that opens.
4. Choose **Delegate to Agent** at the top of that file, or **Delegate to agent** in the **Plans** list. Then pick **Claude Code** to start it in a terminal, which needs the `claude` command, **Another agent** to copy the prompt, or a workflow.
5. Follow the progress, and choose **Mark done** when you are happy.

Plans are Markdown files in `.big-brother/plans/` inside the watched project. You can edit and commit them. An agent will follow whatever a plan says, so read plans from other people before you build them.

## Designing a workflow

1. In the side panel, under **Workflows**, choose **New workflow**. It starts with three stages: tests, build and verify. If your project has tests, build cannot access them and verify can only read them.
2. Select a stage to set its instructions, provider, model, permissions and blocked folders. Drag from the dot under a stage to another stage to connect them.
3. Choose **Delegate to agent** on a plan and pick the workflow. If a stage has no provider, you are asked for one.
4. When a stage is finished, choose **Next** on the plan. Big Brother shows what the next agent can access, closes the previous terminal and starts a new one.

Workflows are Markdown files in `.big-brother/workflows/`. Choose **Open as Markdown** to edit the text instead. Both editors change the same file.

### Blocking folders

| Block | The agent can | The agent cannot |
|---|---|---|
| **No access** | Nothing | Read, run or change the files, or use git, because the history contains them |
| **Read only** | Read and run the files, use git | Change, move or delete the files |

You can block folders for one stage, or for a whole plan with **Cut access…** and **Make read only…** in the **Plans** list. Blocks cover the agent and every command it starts. Big Brother tests them before each start, and does not start the agent if they do not work.

Blocking needs macOS, or Linux or WSL2 with [bubblewrap](https://github.com/containers/bubblewrap) installed. It has been tested on macOS only. Good to know:

- An agent that is already running keeps its access. Close it before you start a stage with blocks.
- Only the files you list are blocked. Copies elsewhere are not, such as build output, another clone or the saved conversation of an earlier agent.
- Test settings outside the folder, such as those in `package.json`, need their own block.
- Code the agent writes is not blocked when you run it yourself.
- On macOS the name of a blocked folder stays visible, Claude Code's own command sandbox does not work inside a block, and the agent cannot open a browser, so sign in first.
- A block guards against an agent that takes shortcuts. It is not protection against malicious software.

## Privacy

Big Brother analyzes your code on your computer. It makes no network requests and uses no AI. It writes to the watched project only in `.big-brother/`, and only when you create, change or delegate a plan or workflow.

Delegating to **Claude Code** starts a separate program, which has its own permissions and sends data to its own service.

## Limitations

Big Brother leaves out a connection it cannot work out from the code, rather than guessing. An arrow that is missing does not prove that two pieces are unrelated.

- Method calls are followed when the code shows the type: a declared type, or an object created right there. Calls on something another function returned are not.
- The data flow view recognizes common databases and services, such as PostgreSQL, Redis and Stripe, but not every library.
- A flowchart shows whole statements. Conditions inside one expression, such as `a ? b : c`, stay in one step.
- Routes are left out when their prefix comes from settings, or when the router is set up in a loop or by a helper function.
- Patterns written without classes are mostly missed.
- Unsaved changes are not shown until you save.
- In a workspace with several folders, only the first is shown.

## Development

You need [Node.js](https://nodejs.org/) 20 or later. Install the dependencies first:

```sh
npm ci --ignore-scripts
```

To try your changes, open this folder in VS Code and press **F5**. A second window opens with the extension loaded, and the command works in that window.

### Build the installable file

```sh
npm run package
```

This creates `big-brother-<version>.vsix` in this folder.

### Commands and folders

| Command | What it does |
|---|---|
| `npm run check` | Type check, tests and production build |
| `npm test` | Tests only |
| `npm run watch` | Rebuild on every change |
| `npm run package` | Build the installable `.vsix` file |

| Folder | Contents |
|---|---|
| `src/core/` | Code analysis, pattern detection, comparison and diagram text. Does not depend on VS Code |
| `src/git/` | Reads the working tree and the last commit |
| `src/extension/` | The VS Code side: panel, file watching, plans, workflows and the sandbox |
| `src/webview/` | The page that draws the diagram and the graph |
| `src/test/` | Tests and sample projects |
