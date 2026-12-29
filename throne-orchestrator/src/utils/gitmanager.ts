import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface BranchWorktree {
  readonly kind: "branch";
  readonly path: string;
  readonly branch: string;
}

export interface DetachedWorktree {
  readonly kind: "detached";
  readonly path: string;
  readonly commit: string;
}

export type GitWorktree =
  | BranchWorktree
  | DetachedWorktree;

/** Local Git operations on a trusted repository. Serialize changes to the same checkout. */
export class GitManager {
  private readonly repositoryPath: string;

  constructor(repositoryPath: string) {
    this.repositoryPath = resolve(repositoryPath);
  }

  /** Create a new branch in a linked worktree. Relative paths are resolved from the repo root. */
  async createWorktree(
    path: string,
    branch: string,
    startPoint = "HEAD"): Promise<BranchWorktree> {
    const root = await this.repositoryRoot();
    if (await this.git(root, "check-ref-format", "--branch", branch) !== branch) {
      throw new Error(`Expected a literal branch name: ${branch}`);
    }
    const startCommit = await this.resolveCommit(root, startPoint);
    const destination = resolve(root, path);
    await this.git(root, "worktree", "add", "-b", branch, "--", destination, startCommit);
    return { kind: "branch", path: await realpath(destination), branch };
  }

  async createDetachedWorktree(
    path: string,
    ref: string
  ): Promise<DetachedWorktree> {
    const root = await this.repositoryRoot();
    const commit = await this.resolveCommit(root, ref);
    const destination = resolve(root, path);

    await this.git(
      root,
      "worktree",
      "add",
      "--detach",
      "--",
      destination,
      commit
    );

    return {
      kind: "detached",
      path: await realpath(destination),
      commit,
    };
  }

  /** Stage all changes in the linked worktree, then commit and return its new HEAD. */
  async commitWorktree(
    worktree: BranchWorktree,
    message: string): Promise<string> {
    if (worktree.kind !== "branch") throw new Error("Committing requires a branch worktree.");
    if (!message.trim()) throw new Error("Commit message cannot be empty.");
    const path = await this.linkedPath(await this.repositoryRoot(), worktree);
    await this.git(path, "add", "-A", "--", ".");
    await this.git(path, "commit", "-m", message);
    return this.resolveCommit(path, "HEAD");
  }

  /** Rebase the linked worktree onto a commit-ish. A conflict is left for the caller to resolve or abort. */
  async rebaseWorktree(
    worktree: BranchWorktree,
    onto: string): Promise<string> {
    if (worktree.kind !== "branch") throw new Error("Rebasing requires a branch worktree.");
    const root = await this.repositoryRoot();
    const path = await this.linkedPath(root, worktree);
    await this.requireClean(path);
    const base = await this.resolveCommit(root, onto);
    await this.git(path, "rebase", "--no-autostash", "--no-update-refs", base);
    return this.resolveCommit(path, "HEAD");
  }

  /** Merge the source worktree's committed HEAD into the target worktree's branch. */
  async mergeWorktree(
    source: GitWorktree,
    target: BranchWorktree,
    expectedCommit: string): Promise<string> {
    if (target.kind !== "branch") throw new Error("The merge target must be a branch worktree.");
    const root = await this.repositoryRoot();
    const sourcePath = await this.registeredPath(root, source);
    const targetPath = await this.registeredPath(root, target);
    if (sourcePath === targetPath) throw new Error("Cannot merge a worktree into itself.");

    await this.requireClean(sourcePath);
    await this.requireClean(targetPath);
    const head = await this.resolveCommit(sourcePath, "HEAD");
    if (head !== expectedCommit) {
      throw new Error("The source worktree has changed since the merge was requested.");
    }
    await this.git(targetPath, "merge", "--ff", "--no-edit", "--no-autostash", head);
    return this.resolveCommit(targetPath, "HEAD");
  }

  private async repositoryRoot(): Promise<string> {
    return realpath(await this.git(this.repositoryPath, "rev-parse", "--show-toplevel"));
  }

  private async linkedPath(root: string, worktree: GitWorktree): Promise<string> {
    const path = await this.registeredPath(root, worktree);
    if (path === root) throw new Error(`Expected a worktree other than the manager's checkout: ${path}`);
    return path;
  }

  private async registeredPath(root: string, worktree: GitWorktree): Promise<string> {
    const path = await realpath(resolve(root, worktree.path));
    const listing = await this.git(root, "worktree", "list", "--porcelain", "-z");
    const entry = listing.split("\0\0").map((record) => record.split("\0"))
      .find(([header]) => header === `worktree ${path}`);
    if (!entry) {
      throw new Error(`Not a registered worktree of this repository: ${path}`);
    }
    if (worktree.kind === "detached") {
      if (!entry.includes("detached") || !entry.includes(`HEAD ${worktree.commit}`)) {
        throw new Error(`Worktree ${path} is no longer detached at ${worktree.commit}.`);
      }
      return path;
    }
    const branch = await this.git(path, "symbolic-ref", "--quiet", "HEAD");
    if (branch !== `refs/heads/${worktree.branch}`) {
      throw new Error(`Worktree ${path} is no longer on branch ${worktree.branch}.`);
    }
    return path;
  }

  private async requireClean(path: string): Promise<void> {
    if (await this.git(path, "status", "--porcelain=v1", "--untracked-files=all")) {
      throw new Error(`Git checkout has uncommitted changes: ${path}`);
    }
  }

  private resolveCommit(path: string, ref: string): Promise<string> {
    return this.git(path, "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`);
  }

  private async git(cwd: string, ...args: string[]): Promise<string> {
    try {
      const { stdout } = await execFileAsync("git", args, {
        cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      });
      return stdout.replace(/\r?\n$/, "");
    } catch (cause) {
      const error = cause as Error & { stderr?: string; stdout?: string };
      const details = [error.stderr?.trim(), error.stdout?.trim()].filter(Boolean).join("\n");
      throw new Error(`git ${args[0]} failed in ${cwd}: ${details || error.message}`, { cause });
    }
  }

  async removeWorktree(
    worktree: GitWorktree
  ): Promise<void> {
    const root = await this.repositoryRoot();
    const path = await this.linkedPath(root, worktree);

    await this.requireClean(path);

    await this.git(root, "worktree", "remove", path);
  }

  async getDiff(
    baseRef: string,
    headRef: string
  ): Promise<string> {
    const root = await this.repositoryRoot();

    const base = await this.resolveCommit(root, baseRef);
    const head = await this.resolveCommit(root, headRef);

    return this.git(
      root,
      "diff",
      "--no-ext-diff",
      base,
      head,
      "--"
    );
  }

  async getHead(worktree: GitWorktree): Promise<string> {
    const root = await this.repositoryRoot();
    const path = await this.registeredPath(root, worktree);

    return this.resolveCommit(path, "HEAD");
  }

  async getStatus(
    worktree: GitWorktree
  ): Promise<string> {
    const root = await this.repositoryRoot();
    const path = await this.registeredPath(root, worktree);

    return this.git(
      path,
      "status",
      "--porcelain=v1",
      "--untracked-files=all"
    );
  }
}
