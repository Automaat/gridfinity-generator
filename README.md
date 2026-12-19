# Gridfinity Generator

See the [editable organizer project format](examples/organizers/README.md)
for the versioned schema, Node and browser validation, and example designs.
Use the [local CLI and stdio MCP server](examples/organizers/local.md) or
the [Gridfinity agent skill](skills/gridfinity/SKILL.md) to plan, preview
and export organizers without a browser.

Everything you need to build a Svelte project, powered by [`sv`](https://github.com/sveltejs/cli).

## Creating a project

If you're seeing this, you've probably already done this step. Congrats!

```sh
# create a new project
npx sv create my-app
```

To recreate this project with the same configuration:

```sh
# recreate this project
npx sv@0.13.1 create --template minimal --types ts --no-install gridfinity-gen
```

## Developing

Once you've created a project and installed dependencies with `npm install` (or `pnpm install` or `yarn`), start a development server:

```sh
npm run dev

# or start the server and open the app in a new browser tab
npm run dev -- --open
```

## Building

To create a production version of your app:

```sh
npm run build
```

You can preview the production build with `npm run preview`.

> To deploy your app, you may need to install an [adapter](https://svelte.dev/docs/kit/adapters) for your target environment.
