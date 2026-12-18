// The Go runner: a tiny program, compiled to WebAssembly (GOOS=wasip1), that interprets a learner's
// Go code with Yaegi (github.com/traefik/yaegi, Apache-2.0) inside the browser.
//
// The page's worker (public/runners/go.worker.js) mounts the workspace at /app and runs:
//
//	runner /app/<entry file> [/app/<other file> ...]
//
// The other .go files of package main in the entry file's folder are loaded first, as with `go run .`;
// then the entry file, whose main() runs. Errors go to stderr with the file and line, and
// the exit code is 1.
//
// Rebuild with: node scripts/build-go.mjs (needs Go 1.24 or newer).
package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/traefik/yaegi/interp"
	"github.com/traefik/yaegi/stdlib"
)

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: runner <file.go>")
		os.Exit(2)
	}
	entry := os.Args[1]
	dir := filepath.Dir(entry)

	i := interp.New(interp.Options{
		GoPath: "/gopath",
		Stdin:  os.Stdin,
		Stdout: os.Stdout,
		Stderr: os.Stderr,
	})
	if err := i.Use(stdlib.Symbols); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	// The other files of package main first (their functions and types), the entry file last: it
	// holds main(), which runs as soon as it is evaluated.
	for _, p := range append(siblings(dir, entry, os.Args[2:]), entry) {
		if _, err := i.EvalPath(p); err != nil {
			fmt.Fprintln(os.Stderr, clean(err.Error()))
			os.Exit(1)
		}
	}
}

// siblings keeps the files (from the command line) that are .go files of package main in the entry's
// folder. The worker names them: WASI hosts differ in whether a folder can be listed.
func siblings(dir, entry string, files []string) []string {
	var out []string
	for _, p := range files {
		if p == entry || filepath.Dir(p) != dir || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
			continue
		}
		b, err := os.ReadFile(p)
		if err == nil && strings.Contains(string(b), "package main") {
			out = append(out, p)
		}
	}
	return out
}

// clean drops the /app/ mount point from paths, so errors name the files as the learner sees them.
func clean(s string) string {
	return strings.ReplaceAll(s, "/app/", "")
}
