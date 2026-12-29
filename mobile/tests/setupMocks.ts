import { mock } from "bun:test";

export interface MockVfsEntry {
  content: string;
  lastModified: number;
}

export const mockVfs = {
  dirs: new Set<string>(["/doc", "/cache"]),
  files: new Map<string, MockVfsEntry>(),
  failAllWrites: false,
  failAsyncWriteWithRejection: false,
  syncWriteCount: 0,
  asyncWriteCount: 0,
  bodyReadDelayMs: 0,
  inFlightBodyReads: 0,
  maxConcurrentBodyReads: 0,
};

export function resetMockVfs(): void {
  mockVfs.dirs.clear();
  mockVfs.dirs.add("/doc");
  mockVfs.dirs.add("/cache");
  mockVfs.files.clear();
  mockVfs.failAllWrites = false;
  mockVfs.failAsyncWriteWithRejection = false;
  mockVfs.syncWriteCount = 0;
  mockVfs.asyncWriteCount = 0;
  mockVfs.bodyReadDelayMs = 0;
  mockVfs.inFlightBodyReads = 0;
  mockVfs.maxConcurrentBodyReads = 0;
}

function normalizePath(...parts: Array<string | { uri?: string; path?: string }>): string {
  const flat: string[] = [];
  for (const p of parts) {
    if (typeof p === "string") {
      flat.push(p);
    } else if (p && typeof p === "object") {
      flat.push(p.path || p.uri || "");
    }
  }
  return ("/" + flat.join("/")).replace(/\/+/g, "/").replace(/\/$/, "") || "/";
}

function parentPath(p: string): string {
  const idx = p.lastIndexOf("/");
  return idx <= 0 ? "/" : p.slice(0, idx);
}

function baseName(p: string): string {
  const idx = p.lastIndexOf("/");
  return idx < 0 ? p : p.slice(idx + 1);
}

export class MockFile {
  readonly path: string;
  readonly uri: string;
  readonly name: string;

  constructor(...parts: Array<string | { uri?: string; path?: string }>) {
    this.path = normalizePath(...parts);
    this.uri = this.path;
    this.name = baseName(this.path);
  }

  get exists(): boolean {
    return mockVfs.files.has(this.path);
  }

  get lastModified(): number {
    return mockVfs.files.get(this.path)?.lastModified ?? 0;
  }

  get size(): number {
    return mockVfs.files.get(this.path)?.content.length ?? 0;
  }

  writeSync(content: string): void {
    mockVfs.syncWriteCount += 1;
    if (mockVfs.failAllWrites) throw new Error("ENOSPC: disk full (sync)");
    mockVfs.dirs.add(parentPath(this.path));
    mockVfs.files.set(this.path, { content, lastModified: Date.now() });
  }

  write(content: string | Uint8Array, options?: { append?: boolean }): Promise<void> | void {
    mockVfs.asyncWriteCount += 1;
    if (mockVfs.failAllWrites) {
      if (mockVfs.failAsyncWriteWithRejection) {
        return Promise.reject(new Error("ENOSPC: disk full (async)"));
      }
      throw new Error("ENOSPC: disk full (write)");
    }
    const text = typeof content === "string" ? content : new TextDecoder().decode(content);
    mockVfs.dirs.add(parentPath(this.path));
    const prev = options?.append ? (mockVfs.files.get(this.path)?.content ?? "") : "";
    mockVfs.files.set(this.path, { content: prev + text, lastModified: Date.now() });
    return Promise.resolve();
  }

  moveSync(dest: MockFile, _opts?: { overwrite?: boolean }): void {
    if (mockVfs.failAllWrites) throw new Error("ENOSPC: moveSync failed");
    const rec = mockVfs.files.get(this.path);
    if (!rec) throw new Error(`ENOENT: ${this.path}`);
    mockVfs.dirs.add(parentPath(dest.path));
    mockVfs.files.set(dest.path, { ...rec, lastModified: Date.now() });
    mockVfs.files.delete(this.path);
  }

  async move(dest: MockFile): Promise<void> {
    this.moveSync(dest, { overwrite: true });
  }

  async text(): Promise<string> {
    const isBody = this.name.startsWith("body_") && this.name.endsWith(".txt");
    if (isBody) {
      mockVfs.inFlightBodyReads += 1;
      if (mockVfs.inFlightBodyReads > mockVfs.maxConcurrentBodyReads) {
        mockVfs.maxConcurrentBodyReads = mockVfs.inFlightBodyReads;
      }
    }
    try {
      if (isBody && mockVfs.bodyReadDelayMs > 0) {
        await new Promise((r) => setTimeout(r, mockVfs.bodyReadDelayMs));
      }
      const rec = mockVfs.files.get(this.path);
      if (!rec) throw new Error(`ENOENT: ${this.path}`);
      return rec.content;
    } finally {
      if (isBody) mockVfs.inFlightBodyReads -= 1;
    }
  }

  delete(): void {
    mockVfs.files.delete(this.path);
  }
}

export class MockDirectory {
  readonly path: string;
  readonly uri: string;
  readonly name: string;

  constructor(...parts: Array<string | { uri?: string; path?: string }>) {
    this.path = normalizePath(...parts);
    this.uri = this.path;
    this.name = baseName(this.path);
  }

  get exists(): boolean {
    return mockVfs.dirs.has(this.path);
  }

  create(_opts?: { intermediates?: boolean; idempotent?: boolean }): void {
    if (mockVfs.failAllWrites) throw new Error("EACCES: cannot create dir");
    mockVfs.dirs.add(this.path);
  }

  list(): Array<MockFile | MockDirectory> {
    const out: Array<MockFile | MockDirectory> = [];
    const prefix = this.path === "/" ? "/" : `${this.path}/`;
    for (const filePath of mockVfs.files.keys()) {
      if (!filePath.startsWith(prefix)) continue;
      const rest = filePath.slice(prefix.length);
      if (!rest.includes("/")) {
        out.push(new MockFile(filePath));
      }
    }
    return out;
  }

  delete(): void {
    const prefix = this.path === "/" ? "/" : `${this.path}/`;
    for (const filePath of [...mockVfs.files.keys()]) {
      if (filePath.startsWith(prefix)) mockVfs.files.delete(filePath);
    }
    mockVfs.dirs.delete(this.path);
  }
}

const mockPaths = { document: "/doc", cache: "/cache" };

let mocksInstalled = false;

/**
 * Installs shared React Native and Expo module mocks for Bun test suites.
 * Idempotent within a single Bun test process so suites never clobber each
 * other's VFS or native module bindings.
 */
export function setupMobileTestMocks(): void {
  if (typeof (globalThis as Record<string, unknown>).__DEV__ === "undefined") {
    (globalThis as Record<string, unknown>).__DEV__ = false;
  }
  if (mocksInstalled) return;
  mocksInstalled = true;

  mock.module("expo-file-system", () => ({
    Directory: MockDirectory,
    File: MockFile,
    Paths: mockPaths,
  }));

  mock.module("expo-secure-store", () => ({
    getItemAsync: async () => null,
    setItemAsync: async () => {},
    deleteItemAsync: async () => {},
  }));

  mock.module("expo-haptics", () => ({
    selectionAsync: async () => {},
    impactAsync: async () => {},
    notificationAsync: async () => {},
    ImpactFeedbackStyle: { Light: 0, Medium: 1 },
    NotificationFeedbackType: { Success: 0, Warning: 1, Error: 2 },
  }));

  mock.module("expo-clipboard", () => ({
    setStringAsync: async () => {},
    getStringAsync: async () => "",
  }));

  mock.module("expo-image-picker", () => ({
    launchImageLibraryAsync: async () => ({ canceled: true }),
    launchCameraAsync: async () => ({ canceled: true }),
    requestCameraPermissionsAsync: async () => ({ granted: true }),
    requestMediaLibraryPermissionsAsync: async () => ({ granted: true }),
    MediaTypeOptions: { Images: "Images", All: "All" },
  }));

  mock.module("expo-sharing", () => ({
    isAvailableAsync: async () => false,
    shareAsync: async () => {},
  }));

  mock.module("react-native-safe-area-context", () => ({
    SafeAreaProvider: ({ children }: { children?: unknown }) => children ?? null,
    SafeAreaView: ({ children }: { children?: unknown }) => children ?? null,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  }));

  mock.module("expo-camera", () => ({
    CameraView: () => null,
    useCameraPermissions: () => [{ granted: false }, async () => ({ granted: false })],
  }));

  mock.module("react-native-svg", () => ({
    __esModule: true,
    default: () => null,
    Svg: () => null,
    Path: () => null,
    Circle: () => null,
    Rect: () => null,
    Line: () => null,
    G: () => null,
    Defs: () => null,
    LinearGradient: () => null,
    RadialGradient: () => null,
    Pattern: () => null,
    ClipPath: () => null,
    Ellipse: () => null,
    Stop: () => null,
    Text: () => null,
    TSpan: () => null,
    Polyline: () => null,
    Polygon: () => null,
  }));

  mock.module("react-native", () => ({
    AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
    Platform: { OS: "ios", select: (obj: Record<string, unknown>) => obj.ios ?? obj.default },
    StyleSheet: {
      create: <T,>(x: T) => x,
      hairlineWidth: 1,
      absoluteFill: {},
      absoluteFillObject: {},
    },
    Dimensions: { get: () => ({ width: 390, height: 844 }) },
    useWindowDimensions: () => ({ width: 390, height: 844 }),
    Appearance: { getColorScheme: () => "dark", addChangeListener: () => ({ remove: () => {} }) },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    Linking: { openURL: async () => {}, canOpenURL: async () => true },
    Share: { share: async () => {} },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Animated: {
      Value: class {
        constructor(_v: number) {}
        setValue() {}
        stopAnimation() {}
        interpolate() {
          return 0;
        }
      },
      ValueXY: class {
        constructor(_v: { x: number; y: number }) {}
        setValue() {}
        getTranslateTransform() {
          return [];
        }
      },
      add: () => 0,
      View: () => null,
      timing: () => ({
        start: (cb?: (r: { finished: boolean }) => void) => cb?.({ finished: true }),
      }),
      spring: () => ({
        start: (cb?: (r: { finished: boolean }) => void) => cb?.({ finished: true }),
      }),
      parallel: () => ({
        start: (cb?: (r: { finished: boolean }) => void) => cb?.({ finished: true }),
      }),
    },
    Alert: { alert: () => {} },
    ActivityIndicator: () => null,
    FlatList: () => null,
    Image: () => null,
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
    KeyboardAvoidingView: () => null,
    Modal: () => null,
    Pressable: () => null,
    processColor: (c: unknown) => c,
    RefreshControl: () => null,
    ScrollView: () => null,
    Switch: () => null,
    Text: () => null,
    TextInput: () => null,
    TouchableOpacity: () => null,
    View: () => null,
  }));
}
