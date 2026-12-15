import { afterEach, expect, test, vi } from "vitest";
import { JSDOM } from "jsdom";
import { defaults, KEY } from "../src/settings";

const boundary = vi.hoisted(() => ({ render: vi.fn(), resize: vi.fn() }));
vi.mock("three", async (original) => {
  const three = await original();
  return {
    ...three,
    // Keep the real scene graph, meshes, math and geometry; replace the GPU
    // boundary and supply deterministic ray intersections for pointer tests.
    WebGLRenderer: class {
      domElement = document.createElement("canvas");
      setPixelRatio() {}
      setClearColor() {}
      setSize = boundary.resize;
      render = boundary.render;
    },
    Raycaster: class {
      setFromCamera() {}
      intersectObjects(objects) {
        return boundary.hit && objects[0]
          ? [{ object: objects[0].children[0] }]
          : [];
      }
      ray = {
        intersectPlane() {
          return boundary.point ? new three.Vector3(...boundary.point) : null;
        },
      };
    },
  };
});
vi.mock("three/addons/controls/OrbitControls.js", async () => {
  const { Vector3 } = await import("three");
  return {
    OrbitControls: class {
      target = new Vector3();
      update = vi.fn();
    },
  };
});

let dom;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  dom?.window.close();
});

async function openStudio({ saved, readDenied = false } = {}) {
  vi.resetModules();
  boundary.render.mockClear();
  boundary.resize.mockClear();
  boundary.hit = true;
  boundary.point = [0, 0, 0];
  dom = new JSDOM('<div id="app"></div>', { url: "http://127.0.0.1/" });
  const { window } = dom;
  const { document } = window;
  if (saved) window.localStorage.setItem(KEY, JSON.stringify(saved));
  const blocked = () => {
    throw new window.DOMException("Denied", "SecurityError");
  };
  if (readDenied)
    vi.spyOn(window.Storage.prototype, "getItem").mockImplementation(blocked);
  const captured = vi.fn();
  window.HTMLCanvasElement.prototype.setPointerCapture = captured;
  window.HTMLElement.prototype.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 800,
    height: 600,
  });
  let frame,
    time = 0;
  vi.spyOn(performance, "now").mockImplementation(() => time);
  for (const [key, value] of Object.entries({
    window,
    document,
    localStorage: window.localStorage,
    devicePixelRatio: 1,
    ResizeObserver: class {
      observe() {}
    },
    requestAnimationFrame(callback) {
      frame = callback;
    },
  }))
    vi.stubGlobal(key, value);
  await import("../src/main");
  const $ = (s) => document.querySelector(s);
  return {
    $,
    captured,
    click(s) {
      $(s).click();
    },
    text(s) {
      return $(s).textContent;
    },
    set(s, value, event = "input") {
      $(s).value = String(value);
      $(s).dispatchEvent(new window.Event(event, { bubbles: true }));
    },
    ticks(n = 1) {
      for (let i = 0; i < n; i++) frame((time += 50));
    },
    key(key, code = key, target = document.body) {
      target.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key,
          code,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    pointer(type, { id = 1, button = 0 } = {}) {
      $("#viewport canvas").dispatchEvent(
        new window.PointerEvent(type, {
          pointerId: id,
          button,
          clientX: 400,
          clientY: 300,
          bubbles: true,
        }),
      );
    },
    hide(hidden = true) {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: hidden,
      });
      document.dispatchEvent(new window.Event("visibilitychange"));
    },
    blur() {
      window.dispatchEvent(new window.Event("blur"));
    },
    saved() {
      return JSON.parse(window.localStorage.getItem(KEY));
    },
    blockWrite() {
      vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(blocked);
    },
  };
}

test("shape study displays moving cross sections, handles empty slices and toggles projection", async () => {
  const s = await openStudio();
  expect(boundary.resize).toHaveBeenCalledWith(800, 600);
  expect(s.text("#title")).toBe("The shape study");
  expect(s.text("#stats")).toMatch(/^8 section vertices/);
  s.set("#angle-XW", 45);
  expect(s.text("#value-XW")).toBe("45°");
  s.set("#shape", "cross", "change");
  expect(s.text("#stats")).toMatch(/section vertices/);
  s.set("#slice", 3);
  expect(s.$("#empty").hidden).toBe(false);
  s.click("#projection-mode");
  expect(s.$("#empty").hidden).toBe(true);
  expect(s.$("#slice").disabled).toBe(true);
  expect(s.text("#stats")).toMatch(/^8 projected vertices/);
  s.click("#slice-mode");
  expect(s.$("#slice").disabled).toBe(false);
  s.set("#offset", 1);
  s.key("[");
  expect(s.text("#offset-value")).toBe("0.80");
  s.key("]");
  expect(s.text("#offset-value")).toBe("1.00");
  s.click("#x-minus");
  s.click("#y-plus");
  expect(s.text("#status")).toMatch(/moved selected toy in y/i);
  s.click("#home");
  s.click("#reset");
  expect(s.text("#slice-value")).toBe("0.00");
});

test("orchard projection shows all neighbors and sweeping reverses at the upper end", async () => {
  const s = await openStudio();
  s.click('[data-scene="orchard"]');
  expect(s.text("#stats")).toMatch(/1 of 3/);
  s.set("#toy", 2, "change");
  expect(s.text("#offset-value")).toBe("1.10");
  s.click("#minus");
  expect(s.text("#offset-value")).toBe("0.90");
  s.click("#plus");
  expect(s.text("#offset-value")).toBe("1.10");
  s.click("#x-plus");
  s.click("#y-minus");
  s.click("#projection-mode");
  expect(s.text("#stats")).toMatch(/3 of 3/);
  s.pointer("pointerdown");
  boundary.point = [0.5, 0.5, 0];
  s.pointer("pointermove");
  s.pointer("pointerup");
  expect(s.captured).toHaveBeenCalledWith(1);
  s.click("#slice-mode");
  s.set("#slice", 2.99);
  s.click("#sweep");
  s.ticks();
  expect(s.text("#slice-value")).toBe("3.00");
  s.ticks(2);
  expect(Number(s.text("#slice-value"))).toBeLessThan(3);
  s.blur();
  expect(s.text("#sweep")).toMatch(/sweep through w/i);
});

test("live and paused room grabs, cancellations, dynamics and tab loss follow the visible controls", async () => {
  const s = await openStudio();
  s.click('[data-scene="room"]');
  s.click("#projection-mode");
  s.click("#pause");
  expect(s.text("#pause")).toMatch(/pause motion/i);
  s.pointer("pointerdown", { button: 2 });
  expect(s.captured).not.toHaveBeenCalled();
  boundary.hit = false;
  s.pointer("pointerdown");
  expect(s.captured).not.toHaveBeenCalled();
  boundary.hit = true;
  s.pointer("pointerdown");
  s.pointer("pointerdown", { id: 2 });
  s.pointer("pointermove", { id: 2 });
  boundary.point = null;
  s.pointer("pointermove");
  boundary.point = [0.4, 0.3, 0];
  s.pointer("pointermove");
  s.ticks();
  s.pointer("pointerup", { id: 2 });
  s.pointer("pointerup");
  expect(s.text("#status")).toMatch(/released into live/i);
  s.key(" ", "Space", s.$("#pause"));
  expect(s.text("#pause")).toMatch(/pause motion/i);
  s.key(" ", "Space");
  expect(s.text("#pause")).toMatch(/play motion/i);
  s.pointer("pointerdown");
  s.pointer("pointerup");
  expect(s.text("#status")).toMatch(/press play to move/i);
  s.pointer("pointerdown");
  s.pointer("pointercancel");
  expect(s.text("#status")).toMatch(/grab cancelled/i);
  s.set("#dynamics", "inertia", "change");
  expect(s.text("#physics-note")).toMatch(/zero.gravity/i);
  s.click("#pause");
  s.pointer("pointerdown");
  boundary.point = [1, 0.6, 0];
  s.pointer("pointermove");
  s.ticks();
  s.pointer("lostpointercapture");
  expect(s.text("#status")).toMatch(/grab cancelled/i);
  s.hide(false);
  expect(s.text("#pause")).toMatch(/pause motion/i);
  s.hide();
  expect(s.text("#pause")).toMatch(/play motion/i);
  expect(s.text("#status")).toMatch(/tab is hidden/i);
});

test("scene settings persist but positions do not; blocked storage is reported", async () => {
  const s = await openStudio({
    saved: { ...defaults(), scene: "room", mode: "projection", slice: 2 },
  });
  expect(s.text("#title")).toBe("The ball room");
  expect(s.text("#pause")).toBe("Play motion");
  s.click('[data-scene="study"]');
  s.set("#slice", 1);
  s.click("#save");
  expect(s.saved()).toMatchObject({ scene: "study", slice: 1 });
  expect(s.text("#status")).toMatch(/toy positions are not saved/i);
  s.blockWrite();
  s.click("#save");
  expect(s.text("#status")).toMatch(/storage unavailable/i);
});

test("blocked storage at startup still allows a labeled PNG export", async () => {
  const s = await openStudio({ readDenied: true });
  const labels = vi.fn();
  const window = dom.window;
  vi.spyOn(window.HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect() {},
    drawImage() {},
    fillText: labels,
  });
  vi.spyOn(window.HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/png;base64,",
  );
  const clicked = vi
    .spyOn(window.HTMLAnchorElement.prototype, "click")
    .mockImplementation(function () {
      expect(this.download).toBe("elsewhere-study.png");
    });
  s.click("#capture");
  expect(clicked).toHaveBeenCalledOnce();
  expect(labels).toHaveBeenCalledWith(
    expect.stringMatching(/shape study/i),
    30,
    45,
  );
  expect(s.text("#status")).toMatch(/downloaded as a png/i);
});

test("turning the solid can reveal a face or a single tangent point", async () => {
  const s = await openStudio();
  s.set("#angle-XW", 45);
  s.set("#slice", Math.SQRT2);
  expect(s.text("#stats")).toBe("4 section vertices");
  expect(s.$("#empty").hidden).toBe(true);
  s.click("#reset");
  s.set("#shape", "cross", "change");
  s.set("#slice", 1.7);
  expect(s.text("#stats")).toBe("1 section vertices · tangent point");
  expect(s.$("#empty").hidden).toBe(true);
  s.set("#slice", 1.71);
  expect(s.text("#stats")).toBe("0 section vertices");
  expect(s.$("#empty").hidden).toBe(false);
});

test("room nudges stop motion and keep the selection inside the walls", async () => {
  const s = await openStudio();
  s.click('[data-scene="room"]');
  s.key(" ", "Space");
  expect(s.text("#status")).toMatch(/playing/i);
  s.click("#pause");
  expect(s.text("#status")).toMatch(/paused/i);
  s.set("#offset", 1.95);
  s.click("#plus");
  expect(s.text("#offset-value")).toBe("1.95");
  s.click("#x-plus");
  expect(s.text("#status")).toMatch(/moved selected toy in x.*paused/i);
  s.key(" ", "Space");
  s.ticks();
  expect(s.text("#pause")).toBe("Pause motion");
});

test("the orchard replaces a tangent sphere with a point before it vanishes", async () => {
  const s = await openStudio();
  s.click('[data-scene="orchard"]');
  s.set("#toy", 2, "change");
  s.set("#offset", 1);
  s.set("#slice", 1.85);
  expect(s.text("#stats")).toMatch(/1 of 3 toys visible.*1 tangent point marker/);
  s.set("#slice", 1.86);
  expect(s.text("#stats")).toMatch(/^0 of 3 toys visible/);
  expect(s.$("#empty").hidden).toBe(false);
});

test("a paused frame keeps the study mesh and a drag moves it in x and y", async () => {
  const s = await openStudio();
  s.ticks();
  const [scene] = boundary.render.mock.lastCall;
  function studyToy() {
    let toy;
    scene.traverse((object) => {
      if (object.userData.toy === 0) toy = object;
    });
    return toy;
  }
  const before = studyToy();
  expect(before.position.toArray()).toEqual([0, 0, 0]);
  s.ticks();
  expect(studyToy()).toBe(before);
  boundary.point = null;
  s.pointer("pointerdown");
  expect(s.captured).toHaveBeenCalledWith(1);
  expect(studyToy().position.toArray()).toEqual([0, 0, 0]);
  boundary.point = [0.6, -0.4, 0];
  s.pointer("pointermove");
  s.pointer("pointerup");
  expect(studyToy().position.toArray()).toEqual([0.6, -0.4, 0]);
});
