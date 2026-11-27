// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DataModel } from "./DataModel";
import type { LoopPlayerData } from "./types";

const STORAGE_KEY = "loopPlayer";

function seedStorage(state: unknown): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function sessionFile(content: unknown): File {
  const text = typeof content === "string" ? content : JSON.stringify(content);
  return new File([text], "session.json", { type: "application/json" });
}

function stateOf(dataModel: DataModel): LoopPlayerData {
  return (dataModel as unknown as { data: LoopPlayerData }).data;
}

const validPersistedState = {
  File: { name: "song.mp3", type: "audio/mpeg", size: 1234, lastModified: 42 },
  PlayRegion: { Start: 10, End: 20 },
  Markers: [{ Time: 5, Label: "Einsatz" }],
  PlaybackSpeed: 1.5,
  WaitTime: 3,
};

describe("DataModel.loadFromLocalStorage", () => {
  let dataModel: DataModel;

  beforeEach(() => {
    localStorage.clear();
    dataModel = new DataModel();
  });

  it("restores a valid persisted state", () => {
    seedStorage(validPersistedState);

    dataModel.loadFromLocalStorage();

    expect(stateOf(dataModel)).toEqual(validPersistedState);
  });

  it("clamps out-of-range speed and wait time", () => {
    seedStorage({ ...validPersistedState, PlaybackSpeed: 5, WaitTime: 20 });

    dataModel.loadFromLocalStorage();

    expect(dataModel.getPlaybackSpeed()).toBe(2);
    expect(dataModel.getWaitTime()).toBe(10);
  });

  it("swaps a play region whose end lies before its start", () => {
    seedStorage({ ...validPersistedState, PlayRegion: { Start: 30, End: 12 } });

    dataModel.loadFromLocalStorage();

    expect(dataModel.getPlayRegion()).toEqual({ Start: 12, End: 30 });
  });

  it("drops play regions with invalid bounds", () => {
    seedStorage({
      ...validPersistedState,
      PlayRegion: { Start: "a", End: 5 },
    });

    dataModel.loadFromLocalStorage();

    expect(dataModel.getPlayRegion()).toBeNull();
  });

  it("keeps only markers with a finite-number time and a string label", () => {
    seedStorage({
      ...validPersistedState,
      Markers: [
        { Time: 1, Label: "gut" },
        { Time: "2", Label: "schlecht" },
        { Time: 3, Label: 4 },
        { Time: Number.POSITIVE_INFINITY, Label: "unendlich" },
        "kein Objekt",
        { Time: 7 },
      ],
    });

    dataModel.loadFromLocalStorage();

    expect(dataModel.getMarkers()).toEqual([{ Time: 1, Label: "gut" }]);
  });

  it("falls back to defaults on corrupted JSON", () => {
    localStorage.setItem(STORAGE_KEY, "{ nicht json");

    dataModel.loadFromLocalStorage();

    expect(dataModel.getPlaybackSpeed()).toBe(1);
    expect(dataModel.getWaitTime()).toBe(0);
    expect(dataModel.getPlayRegion()).toBeNull();
    expect(dataModel.getMarkers()).toEqual([]);
  });

  it("keeps current values for fields missing from storage", () => {
    dataModel.setPlaybackSpeed(1.7);
    dataModel.setWaitTime(4);
    dataModel.setPlayRegion(8, 9);

    seedStorage({ PlaybackSpeed: 1.25 });

    dataModel.loadFromLocalStorage();

    expect(dataModel.getPlaybackSpeed()).toBe(1.25);
    expect(dataModel.getWaitTime()).toBe(4);
    expect(dataModel.getPlayRegion()).toEqual({ Start: 8, End: 9 });
    expect(dataModel.getMarkers()).toEqual([]);
  });

  it("normalizes wrong-typed File members to their defaults", () => {
    seedStorage({
      ...validPersistedState,
      File: { name: 5, type: true, size: "x", lastModified: null },
    });

    dataModel.loadFromLocalStorage();

    expect(stateOf(dataModel).File).toEqual({
      name: "",
      type: "audio/*",
      size: 0,
      lastModified: 0,
    });
  });

  it("falls back to the default state when the top level is not an object", () => {
    seedStorage(42);

    dataModel.loadFromLocalStorage();

    expect(stateOf(dataModel)).toEqual({
      File: null,
      PlayRegion: null,
      Markers: [],
      PlaybackSpeed: 1,
      WaitTime: 0,
    });
  });

  it("drops unknown top-level fields", () => {
    seedStorage({ ...validPersistedState, Extra: "x" });

    dataModel.loadFromLocalStorage();

    expect(stateOf(dataModel)).toEqual(validPersistedState);
  });
});

describe("DataModel.importFromJson", () => {
  let dataModel: DataModel;

  beforeEach(() => {
    localStorage.clear();
    dataModel = new DataModel();
  });

  it("merges a valid session file and persists it", async () => {
    const imported = await dataModel.importFromJson(
      sessionFile(validPersistedState),
    );

    expect(imported.PlayRegion).toEqual({ Start: 10, End: 20 });
    expect(imported.Markers).toEqual([{ Time: 5, Label: "Einsatz" }]);
    expect(imported.PlaybackSpeed).toBe(1.5);
    expect(imported.WaitTime).toBe(3);
    expect(imported.File).toEqual(validPersistedState.File);

    const stored: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null",
    );
    expect(stored).toEqual(validPersistedState);
  });

  it("keeps current values for fields missing from the session", async () => {
    dataModel.setWaitTime(5);

    const imported = await dataModel.importFromJson(
      sessionFile({ PlaybackSpeed: 0.75 }),
    );

    expect(imported.PlaybackSpeed).toBe(0.75);
    expect(imported.WaitTime).toBe(5);
  });

  it("normalizes and clamps the imported state", async () => {
    const imported = await dataModel.importFromJson(
      sessionFile({
        PlayRegion: { Start: 30, End: 12 },
        Markers: [{ Time: 1, Label: "gut" }, { Time: 2 }],
        PlaybackSpeed: 9,
        WaitTime: -4,
      }),
    );

    expect(imported.PlayRegion).toEqual({ Start: 12, End: 30 });
    expect(imported.Markers).toEqual([{ Time: 1, Label: "gut" }]);
    expect(imported.PlaybackSpeed).toBe(2);
    expect(imported.WaitTime).toBe(0);
  });

  it("rejects a session whose top level is not an object", async () => {
    await expect(dataModel.importFromJson(sessionFile(42))).rejects.toThrow(
      "Ungültiges Session-Datei-Format.",
    );
  });

  it("rejects malformed JSON with a German error", async () => {
    await expect(
      dataModel.importFromJson(sessionFile("{ kaputt")),
    ).rejects.toThrow("Ungültiges Session-Datei-Format.");
  });

  it("rejects a missing file", async () => {
    await expect(dataModel.importFromJson(null)).rejects.toThrow(
      "Keine Datei übergeben.",
    );
  });

  it("ignores an Audio value that is not a data URL", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const imported = await dataModel.importFromJson(
      sessionFile({
        ...validPersistedState,
        Audio: "https://example.com/a.mp3",
      }),
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(imported.PlaybackSpeed).toBe(1.5);
    vi.unstubAllGlobals();
  });

  it("imports embedded audio and stores it in IndexedDB", async () => {
    const audioBlob = new Blob(["Hall Hallo"], { type: "audio/mpeg" });
    const fetchSpy = vi.fn(async () => ({ blob: async () => audioBlob }));
    vi.stubGlobal("fetch", fetchSpy);
    const putSpy = vi
      .spyOn(
        dataModel as unknown as {
          _putAudioBlob: (blob: Blob) => Promise<void>;
        },
        "_putAudioBlob",
      )
      .mockResolvedValue(undefined);

    const imported = await dataModel.importFromJson(
      sessionFile({
        ...validPersistedState,
        Audio: "data:audio/mpeg;base64,SGFsbG8=",
      }),
    );

    expect(fetchSpy).toHaveBeenCalledWith("data:audio/mpeg;base64,SGFsbG8=");
    expect(putSpy).toHaveBeenCalledWith(audioBlob);
    expect(imported.File).toEqual(validPersistedState.File);
    vi.unstubAllGlobals();
  });

  it("derives file metadata for an audio-only session imported over an existing file", async () => {
    seedStorage(validPersistedState);
    dataModel.loadFromLocalStorage();
    const audioBlob = new Blob(["Hall Hallo"], { type: "audio/mpeg" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ blob: async () => audioBlob })),
    );
    vi.spyOn(
      dataModel as unknown as {
        _putAudioBlob: (blob: Blob) => Promise<void>;
      },
      "_putAudioBlob",
    ).mockResolvedValue(undefined);

    const imported = await dataModel.importFromJson(
      sessionFile({ Audio: "data:audio/mpeg;base64,SGFsbG8=" }),
    );

    expect(imported.File).toEqual({
      name: "",
      type: "audio/mpeg",
      size: audioBlob.size,
      lastModified: 0,
    });
    vi.unstubAllGlobals();
  });

  it("derives file metadata when an audio-only session has none", async () => {
    const audioBlob = new Blob(["Hall Hallo"], { type: "audio/mpeg" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ blob: async () => audioBlob })),
    );
    vi.spyOn(
      dataModel as unknown as {
        _putAudioBlob: (blob: Blob) => Promise<void>;
      },
      "_putAudioBlob",
    ).mockResolvedValue(undefined);

    const imported: LoopPlayerData = await dataModel.importFromJson(
      sessionFile({ Audio: "data:audio/mpeg;base64,SGFsbG8=" }),
    );

    expect(imported.File).toEqual({
      name: "",
      type: "audio/mpeg",
      size: audioBlob.size,
      lastModified: 0,
    });
    vi.unstubAllGlobals();
  });

  it("rejects an embedded audio that cannot be decoded", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network error");
      }),
    );

    await expect(
      dataModel.importFromJson(
        sessionFile({ Audio: "data:audio/mpeg;base64,SGFsbG8=" }),
      ),
    ).rejects.toThrow(
      "Die eingebettete Audiodatei konnte nicht geladen werden.",
    );
    vi.unstubAllGlobals();
  });

  it("settings mode keeps the current file and embedded audio untouched", async () => {
    seedStorage(validPersistedState);
    dataModel.loadFromLocalStorage();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const putSpy = vi
      .spyOn(
        dataModel as unknown as {
          _putAudioBlob: (blob: Blob) => Promise<void>;
        },
        "_putAudioBlob",
      )
      .mockResolvedValue(undefined);

    const imported = await dataModel.importFromJson(
      sessionFile({
        File: {
          name: "other.mp3",
          type: "audio/mpeg",
          size: 99,
          lastModified: 1,
        },
        PlayRegion: { Start: 2, End: 4 },
        Markers: [{ Time: 3, Label: "Neu" }],
        PlaybackSpeed: 9,
        WaitTime: 7,
        Audio: "data:audio/mpeg;base64,SGFsbG8=",
      }),
      "settings",
    );

    expect(imported).toEqual({
      File: validPersistedState.File,
      PlayRegion: { Start: 2, End: 4 },
      Markers: [{ Time: 3, Label: "Neu" }],
      PlaybackSpeed: 2,
      WaitTime: 7,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(putSpy).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null")).toEqual(
      imported,
    );
    vi.unstubAllGlobals();
  });

  it("settings mode keeps current values for fields missing from the session", async () => {
    seedStorage(validPersistedState);
    dataModel.loadFromLocalStorage();

    const imported = await dataModel.importFromJson(
      sessionFile({ PlaybackSpeed: 0.75 }),
      "settings",
    );

    expect(imported).toEqual({
      ...validPersistedState,
      PlaybackSpeed: 0.75,
    });
  });
});

describe("DataModel session status", () => {
  let dataModel: DataModel;

  beforeEach(() => {
    localStorage.clear();
    dataModel = new DataModel();
  });

  it("is clean and unnamed before any session was loaded", () => {
    expect(dataModel.getSessionFileName()).toBeNull();
    expect(dataModel.isSessionDirty()).toBe(false);
  });

  it("tracks the imported file name and starts clean", async () => {
    await dataModel.importFromJson(sessionFile(validPersistedState));

    expect(dataModel.getSessionFileName()).toBe("session.json");
    expect(dataModel.isSessionDirty()).toBe(false);
  });

  it("reports changes to region, markers, speed and wait time", async () => {
    await dataModel.importFromJson(sessionFile(validPersistedState));

    dataModel.setPlayRegion(1, 2);
    dataModel.saveToLocalStorage();
    expect(dataModel.isSessionDirty()).toBe(true);

    dataModel.deletePlayRegion();
    dataModel.setMarkers([]);
    dataModel.setPlaybackSpeed(0.75);
    dataModel.setWaitTime(9);
    dataModel.saveToLocalStorage();
    expect(dataModel.isSessionDirty()).toBe(true);
  });

  it("becomes clean again when the session content is restored", async () => {
    await dataModel.importFromJson(sessionFile(validPersistedState));

    dataModel.setPlaybackSpeed(1.75);
    dataModel.saveToLocalStorage();
    expect(dataModel.isSessionDirty()).toBe(true);

    dataModel.setPlaybackSpeed(validPersistedState.PlaybackSpeed);
    dataModel.saveToLocalStorage();

    expect(dataModel.isSessionDirty()).toBe(false);
  });

  it("restores the tracked session and dirty state after reload", async () => {
    await dataModel.importFromJson(sessionFile(validPersistedState));
    dataModel.setWaitTime(7);
    dataModel.saveToLocalStorage();

    const reloaded = new DataModel();
    reloaded.loadFromLocalStorage();

    expect(reloaded.getSessionFileName()).toBe("session.json");
    expect(reloaded.isSessionDirty()).toBe(true);
  });

  it("rebaselines once after the post-import restore normalization", async () => {
    await dataModel.importFromJson(sessionFile(validPersistedState));
    dataModel.setMarkers([{ Time: 99, Label: "Normalisiert" }]);
    dataModel.saveToLocalStorage();
    expect(dataModel.isSessionDirty()).toBe(true);

    dataModel.rebaselineSession();
    expect(dataModel.isSessionDirty()).toBe(false);

    const reloaded = new DataModel();
    reloaded.loadFromLocalStorage();
    expect(reloaded.isSessionDirty()).toBe(false);
    reloaded.setPlaybackSpeed(1.9);
    reloaded.saveToLocalStorage();
    expect(reloaded.isSessionDirty()).toBe(true);
  });

  it("keeps a pending change dirty when the rebaseline is cancelled", async () => {
    await dataModel.importFromJson(sessionFile(validPersistedState));
    dataModel.setMarkers([{ Time: 99, Label: "Normalisiert" }]);
    dataModel.saveToLocalStorage();
    dataModel.cancelPendingRebaseline();

    const reloaded = new DataModel();
    reloaded.loadFromLocalStorage();

    expect(reloaded.isSessionDirty()).toBe(true);
  });

  it("drops a tracked session whose baseline is corrupt", () => {
    localStorage.setItem(
      "loopPlayerSession",
      JSON.stringify({ fileName: "x.json", baseline: 42 }),
    );

    dataModel.loadFromLocalStorage();

    expect(dataModel.getSessionFileName()).toBeNull();
    expect(dataModel.isSessionDirty()).toBe(false);
  });

  it("clears the dirty state after a successful export", async () => {
    await dataModel.importFromJson(sessionFile(validPersistedState));
    dataModel.setMarkers([]);
    dataModel.saveToLocalStorage();
    expect(dataModel.isSessionDirty()).toBe(true);

    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:session");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      () => undefined,
    );
    vi.spyOn(
      dataModel as unknown as {
        _getAudioBlob: () => Promise<Blob | null>;
      },
      "_getAudioBlob",
    ).mockResolvedValue(null);

    await dataModel.exportToJson();

    expect(dataModel.getSessionFileName()).toBe("loop_player_session.json");
    expect(dataModel.isSessionDirty()).toBe(false);
    vi.restoreAllMocks();
  });

  it("uses the exported snapshot as the baseline when state changes during export", async () => {
    await dataModel.importFromJson(sessionFile(validPersistedState));
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:session");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      () => undefined,
    );
    vi.spyOn(
      dataModel as unknown as {
        _getAudioBlob: () => Promise<Blob | null>;
      },
      "_getAudioBlob",
    ).mockImplementation(async () => {
      dataModel.setPlaybackSpeed(1.75);
      dataModel.saveToLocalStorage();
      return null;
    });

    await dataModel.exportToJson();

    expect(dataModel.getPlaybackSpeed()).toBe(1.75);
    expect(dataModel.isSessionDirty()).toBe(true);
    vi.restoreAllMocks();
  });
});
