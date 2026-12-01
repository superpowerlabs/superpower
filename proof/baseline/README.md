# The baseline

The import map of the empty skeleton, made when the repo was started (, 25 Nov 2026). After each slice (§5), make the map again the same way and compare: there should be no wrong-way arrows, fewer copies, and no file over 1,500 lines once slice 8 is done.

How it was made: Graphify 0.9.120 (Graphify the test machine, Apache 2.0) in its own Python environment, run on a copy of this repo without node_modules or .git:

```sh
GRAPHIFY_BACKEND=none graphify update .
```

No model keys were set and web access was pointed at a dead address. Graphify read the code on this machine only; its report says "Token cost: 0 input · 0 output".

- graphify/GRAPH_REPORT.md: the summary (145 names, 181 links, 23 groups).
- graphify/graph.json: the full map.
- graphify/graph.html: the map as a page.
- graphify/manifest.json: the files it read.

Do not edit these by hand. The guards and the TypeScript check skip this folder.
