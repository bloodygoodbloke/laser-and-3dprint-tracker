import fs from "node:fs";
import path from "node:path";
import { assertSafeStorageName, storageLog, type StorageService, type StoredFile } from "./types.js";

export class LocalStorageProvider implements StorageService {
  readonly provider = "local" as const;
  readonly location: string;

  constructor(private readonly directory: string) {
    this.location = directory;
  }

  private resolve(name: string) {
    assertSafeStorageName(name);
    const resolved = path.resolve(this.directory, ...name.split("/"));
    const root = path.resolve(this.directory);
    if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
      throw new Error(`Invalid storage file name: ${name}`);
    }
    return resolved;
  }

  async put(name: string, data: Buffer) {
    const filePath = this.resolve(name);
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, data, { flag: "wx" });
    storageLog("local upload saved", { name, bytes: data.length, directory: this.directory });
  }

  async get(name: string): Promise<StoredFile | null> {
    const filePath = this.resolve(name);
    try {
      const stat = await fs.promises.stat(filePath);
      return { stream: fs.createReadStream(filePath), size: stat.size };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async exists(name: string) {
    try {
      await fs.promises.access(this.resolve(name));
      return true;
    } catch {
      return false;
    }
  }

  async delete(name: string) {
    try {
      await fs.promises.unlink(this.resolve(name));
      storageLog("local file deleted", { name });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  async list() {
    const names: string[] = [];
    const walk = async (directory: string, prefix = "") => {
      let entries;
      try {
        entries = await fs.promises.readdir(directory, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
      }
      for (const entry of entries) {
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await walk(path.join(directory, entry.name), relative);
        else if (entry.isFile()) names.push(relative);
      }
    };
    await walk(this.directory);
    return names.sort();
  }
}
