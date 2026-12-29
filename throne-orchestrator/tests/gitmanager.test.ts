import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { GitManager } from "../src/utils/gitmanager.js";

const exec = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await exec("git", args, { cwd, encoding: "utf8" })).stdout.trimEnd();
}

async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "agneya-git-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  await git(dir, "init", "--initial-branch=main", repo);
  await git(repo, "config", "user.name", "Agneya Test");
  await git(repo, "config", "user.email", "test@example.invalid");
  await git(repo, "config", "commit.gpgSign", "false");
  await git(repo, "config", "core.hooksPath", "/dev/null");
  await writeFile(join(repo, "base.txt"), "base\n");
  await git(repo, "add", "base.txt");
  await git(repo, "commit", "-m", "Base");
  return { dir, repo, manager: new GitManager(repo) };
}

test("creates, commits, rebases, and merges a feature worktree", async (t) => {
  const { dir, repo, manager } = await setup(t);
  const worktree = await manager.createWorktree(join(dir, "feature checkout"), "feature");
  assert.equal(await git(worktree.path, "branch", "--show-current"), "feature");
  await writeFile(join(worktree.path, "feature.txt"), "feature\n");
  const originalFeature = await manager.commitWorktree(worktree, "Add feature");
  assert.equal(await git(worktree.path, "status", "--porcelain"), "");
  assert.equal(await git(repo, "branch", "--show-current"), "main");

  await writeFile(join(repo, "main.txt"), "main\n");
  await git(repo, "add", "main.txt");
  await git(repo, "commit", "-m", "Advance main");
  const main = await git(repo, "rev-parse", "HEAD");

  const rebased = await manager.rebaseWorktree(worktree, "main");
  assert.notEqual(rebased, originalFeature);
  assert.equal(await git(worktree.path, "rev-parse", "HEAD^"), main);
  assert.equal(await git(repo, "rev-parse", "HEAD"), main);
  assert.equal(await manager.mergeWorktree(worktree, { kind: "branch", path: repo, branch: "main" }), rebased);
  assert.equal(await readFile(join(repo, "feature.txt"), "utf8"), "feature\n");
  assert.equal(await readFile(join(repo, "main.txt"), "utf8"), "main\n");
});

test("merges into the explicit linked target without moving the manager checkout", async (t) => {
  const { dir, repo, manager } = await setup(t);
  const source = await manager.createWorktree(join(dir, "source"), "feature");
  const target = await manager.createWorktree(join(dir, "target"), "integration");
  const main = await git(repo, "rev-parse", "HEAD");
  await writeFile(join(source.path, "feature.txt"), "feature\n");
  const commit = await manager.commitWorktree(source, "Add feature");

  await assert.rejects(manager.mergeWorktree(source, source), /into itself/);
  await assert.rejects(manager.mergeWorktree(source, { ...target, branch: "other" }), /no longer on branch other/);
  assert.equal(await manager.mergeWorktree(source, target), commit);
  assert.equal(await readFile(join(target.path, "feature.txt"), "utf8"), "feature\n");
  assert.equal(await git(repo, "rev-parse", "HEAD"), main);
});

test("protects dirty checkouts and rejects unregistered paths", async (t) => {
  const { dir, repo, manager } = await setup(t);
  const worktree = await manager.createWorktree(join(dir, "feature"), "feature");
  await writeFile(join(worktree.path, "untracked.txt"), "uncommitted\n");
  await assert.rejects(manager.rebaseWorktree(worktree, "main"), /uncommitted changes/);
  await manager.commitWorktree(worktree, "Commit feature");
  await writeFile(join(repo, "base.txt"), "local changes\n");
  await assert.rejects(manager.mergeWorktree(worktree, { kind: "branch", path: repo, branch: "main" }), /uncommitted changes/);
  assert.equal(await readFile(join(repo, "base.txt"), "utf8"), "local changes\n");
  await assert.rejects(manager.commitWorktree({ kind: "branch", branch: "feature", path: dir }, "Wrong checkout"), /Not a registered worktree/);
});

test("verifies detached worktrees without looking for a branch", async (t) => {
  const { dir, repo, manager } = await setup(t);
  const detached = await manager.createDetachedWorktree(join(dir, "detached"), "main");
  assert.equal(await manager.getHead(detached), await git(repo, "rev-parse", "HEAD"));
  await assert.rejects(manager.getHead({ ...detached, commit: "stale" }), /no longer detached at stale/);
  await assert.rejects(manager.commitWorktree(detached, "Change"), /requires a branch worktree/);
  await assert.rejects(manager.mergeWorktree({ kind: "branch", path: repo, branch: "main" }, detached), /merge target must be a branch/);
  await manager.removeWorktree(detached);
});

test("reports merge conflicts and leaves the conflict available to resolve", async (t) => {
  const { dir, repo, manager } = await setup(t);
  const worktree = await manager.createWorktree(join(dir, "feature"), "feature");
  await writeFile(join(worktree.path, "base.txt"), "feature change\n");
  await manager.commitWorktree(worktree, "Change base on feature");
  await writeFile(join(repo, "base.txt"), "main change\n");
  await git(repo, "add", "base.txt");
  await git(repo, "commit", "-m", "Change base on main");

  await assert.rejects(manager.mergeWorktree(worktree, { kind: "branch", path: repo, branch: "main" }), /git merge failed.*CONFLICT/s);
  assert.match(await git(repo, "status", "--short"), /^UU base\.txt$/m);
  await git(repo, "merge", "--abort");
  assert.equal(await readFile(join(repo, "base.txt"), "utf8"), "main change\n");
});
