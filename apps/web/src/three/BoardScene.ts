import * as THREE from 'three';
import type { Card, Gem, Noble, PublicGameState, RuleEvent, Tokens } from '../lib/protocol';
import { GEMS } from '../lib/protocol';
import {
  BOARD_BOUNDS,
  COMPACT_BOUNDS,
  CARD_H,
  CARD_T,
  CARD_W,
  GEM_Z,
  NOBLE,
  NOBLE_Z,
  cardPos,
  deckPos,
  fitDistance,
  gemX,
  nobleXs,
  seatAnchor,
  type Vec2,
} from './layout';
import { DEFAULT_PALETTE, SNAP, readPalette, shade, snap, stepped, type Palette } from './pixel';
import { TextureCache } from './textures';

export type PickTarget =
  | { kind: 'card'; id: number; tier: 1 | 2 | 3 }
  | { kind: 'deck'; tier: 1 | 2 | 3 }
  | { kind: 'gem'; gem: Gem }
  | { kind: 'noble'; id: number };

export interface SceneSelection {
  cardId: number | null;
  deckTier: number | null;
  gems: Gem[];
}

export interface SceneInput {
  view: PublicGameState;
  /** game.state version; animation runs once per version */
  version: number;
  mySeat: number | null;
  selection: SceneSelection;
  /** face-up card ids the viewer could buy right now (guidance glow) */
  affordable: ReadonlySet<number>;
  /** gem piles that are takeable right now (guidance glow) */
  takeable: ReadonlySet<Gem>;
  /** card / deck the keyboard focus is on (drawn as a bright frame + lift) */
  focus?: PickTarget | null;
  /** events of the transition just applied; animated only when `animate` */
  events: RuleEvent[];
  animate: boolean;
}

const STEP_FPS = 12; // "snappy": the scene only advances 12 times a second
const TOKEN_H = 0.125;
const TOKEN_R = 0.4;
const GEM_CAP = 16;

interface Tween {
  obj: THREE.Object3D;
  from: THREE.Vector3;
  to: THREE.Vector3;
  start: number;
  dur: number;
  steps: number;
  arc: number;
  onDone?: () => void;
  delay: number;
}

interface CardObj {
  group: THREE.Group;
  mesh: THREE.Mesh;
  glow: THREE.Mesh;
  id: number;
  tier: 1 | 2 | 3;
  base: THREE.Vector3;
  lift: number;
  glowColor: string | null;
}

const _ray = new THREE.Raycaster();

export class BoardScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 0.5, 100);
  private tex: TextureCache;
  private pal: Palette;
  private cards = new Map<number, CardObj>();
  private nobles = new Map<number, THREE.Mesh>();
  private decks: { mesh: THREE.Mesh; label: THREE.Mesh; tier: 1 | 2 | 3; count: number }[] = [];
  private gemInst = new Map<Gem, THREE.InstancedMesh>();
  private gemHit = new Map<Gem, THREE.Mesh>();
  private gemRing = new Map<Gem, THREE.Mesh>();
  private tweens: Tween[] = [];
  private disposables: { dispose(): void }[] = [];
  private raf = 0;
  private lastStep = -1;
  private dirty = true;
  private input: SceneInput | null = null;
  private hover: PickTarget | null = null;
  private w = 1;
  private h = 1;
  private pitch = 58;
  private bankVisible = true;
  private focusFrame = new THREE.Group();
  private ringOn = new Map<Gem, boolean>();
  private disposed = false;
  private tokenGeo!: THREE.CylinderGeometry;
  private cardGeo: THREE.BoxGeometry;
  private sideMat: THREE.MeshBasicMaterial;
  private glowGeo: THREE.BoxGeometry;
  private lastVersionAnimated = -1;
  onPick: (t: PickTarget) => void = () => {};
  onHover: (t: PickTarget | null) => void = () => {};

  constructor(readonly canvas: HTMLCanvasElement, palette?: Palette) {
    this.pal = palette ?? (typeof document !== 'undefined' ? readPalette() : DEFAULT_PALETTE);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
    this.renderer.setClearColor(new THREE.Color(this.pal.bg));
    this.tex = new TextureCache(this.pal);
    this.cardGeo = new THREE.BoxGeometry(CARD_W, CARD_T, CARD_H);
    this.glowGeo = new THREE.BoxGeometry(CARD_W + 0.125, CARD_T * 0.5, CARD_H + 0.125);
    this.sideMat = new THREE.MeshBasicMaterial({ color: shade(this.pal.surface, 0.1) });
    this.disposables.push(this.cardGeo, this.glowGeo, this.sideMat, this.tex);
    this.buildStatic();
    this.attachPointer();
    this.setSize(canvas.clientWidth || 300, canvas.clientHeight || 400, window.devicePixelRatio || 1);
  }

  // ---- static scene ---------------------------------------------------------

  private buildStatic() {
    const lightA = new THREE.AmbientLight(0xffffff, 1.7);
    const lightD = new THREE.DirectionalLight(0xffffff, 1.4);
    lightD.position.set(-3, 8, 4);
    this.scene.add(lightA, lightD);

    // keyboard-focus frame: four bars around a card / deck, hidden until something is focused
    const barGeo = new THREE.BoxGeometry(1, 1, 1);
    const barMat = new THREE.MeshBasicMaterial({ color: this.pal.text });
    this.focusFrame.visible = false;
    for (let i = 0; i < 4; i++) this.focusFrame.add(new THREE.Mesh(barGeo, barMat));
    this.scene.add(this.focusFrame);
    this.disposables.push(barGeo, barMat);

    const b = BOARD_BOUNDS;
    const w = b.maxX - b.minX + 1.5;
    const d = b.maxZ - b.minZ + 1.5;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;

    const felt = this.tex.table();
    felt.wrapS = felt.wrapT = THREE.RepeatWrapping;
    felt.repeat.set(w / 4, d / 4);
    const table = new THREE.Mesh(new THREE.BoxGeometry(w, 0.25, d), [
      this.woodMat(),
      this.woodMat(),
      new THREE.MeshBasicMaterial({ map: felt }),
      this.woodMat(),
      this.woodMat(),
      this.woodMat(),
    ]);
    table.position.set(snap(cx), -0.125 - CARD_T / 2, snap(cz));
    this.scene.add(table);
    this.disposables.push(table.geometry);

    // rim: four wooden bars
    const rim = this.woodMat();
    const t = 0.25;
    const bars: [number, number, number, number][] = [
      [w + t * 2, t, cx, cz - d / 2 - t / 2],
      [w + t * 2, t, cx, cz + d / 2 + t / 2],
      [t, d, cx - w / 2 - t / 2, cz],
      [t, d, cx + w / 2 + t / 2, cz],
    ];
    for (const [bw, bd, x, z] of bars) {
      const g = new THREE.BoxGeometry(bw, 0.4, bd);
      const m = new THREE.Mesh(g, rim);
      m.position.set(snap(x), -0.05, snap(z));
      this.scene.add(m);
      this.disposables.push(g);
    }

    // deck stacks (boxes) + count labels
    for (const tier of [1, 2, 3] as const) {
      const mats = [this.sideMat, this.sideMat, new THREE.MeshBasicMaterial({ map: this.tex.back(tier) }), this.sideMat, this.sideMat, this.sideMat];
      const geo = new THREE.BoxGeometry(CARD_W, 1, CARD_H);
      const mesh = new THREE.Mesh(geo, mats);
      const p = deckPos(tier);
      mesh.position.set(p.x, 0, p.z);
      mesh.userData.pick = { kind: 'deck', tier } satisfies PickTarget;
      this.scene.add(mesh);
      const label = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.4), new THREE.MeshBasicMaterial({ transparent: true }));
      label.rotation.x = -Math.PI / 2;
      label.position.set(p.x + 0.25, 0.4, p.z + CARD_H / 2 - 0.2);
      this.scene.add(label);
      this.disposables.push(geo, label.geometry, ...mats.filter((m) => m !== this.sideMat));
      this.decks.push({ mesh, label, tier, count: -1 });
    }

    // gem tokens: one instanced mesh per colour (6 draw calls for up to 96 tokens)
    this.tokenGeo = new THREE.CylinderGeometry(TOKEN_R, TOKEN_R, TOKEN_H, 8, 1);
    this.disposables.push(this.tokenGeo);
    GEMS.forEach((gem, i) => {
      const side = new THREE.MeshLambertMaterial({ color: shade(this.pal.gems[gem], -0.25), flatShading: true });
      const top = new THREE.MeshBasicMaterial({ map: this.tex.token(gem) });
      const inst = new THREE.InstancedMesh(this.tokenGeo, [side, top, side], GEM_CAP);
      inst.count = 0;
      inst.frustumCulled = false;
      this.scene.add(inst);
      this.gemInst.set(gem, inst);
      this.disposables.push(side, top);

      const hitGeo = new THREE.CylinderGeometry(0.5, 0.5, 1.2, 6);
      const hit = new THREE.Mesh(hitGeo, new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.set(gemX(i), 0.5, GEM_Z);
      hit.userData.pick = { kind: 'gem', gem } satisfies PickTarget;
      this.scene.add(hit);
      this.gemHit.set(gem, hit);
      this.disposables.push(hitGeo);

      const ringGeo = new THREE.CylinderGeometry(0.56, 0.56, 0.03, 8);
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: this.pal.accent }));
      ring.position.set(gemX(i), 0.0, GEM_Z);
      ring.visible = false;
      this.scene.add(ring);
      this.gemRing.set(gem, ring);
      this.disposables.push(ringGeo);
    });
  }

  private woodMat() {
    const m = new THREE.MeshLambertMaterial({ map: this.tex.wood(), flatShading: true });
    this.disposables.push(m);
    return m;
  }

  // ---- sizing / camera ------------------------------------------------------

  setSize(width: number, height: number, dpr: number) {
    this.w = Math.max(1, Math.floor(width));
    this.h = Math.max(1, Math.floor(height));
    this.renderer.setPixelRatio(Math.min(2, Math.max(1, Math.round(dpr))));
    this.renderer.setSize(this.w, this.h, false);
    this.camera.aspect = this.w / this.h;
    // Portrait phones: straight top-down view fitted edge to edge so each card is ~60 css px wide (cost chips stay legible).
    const topDown = this.w < 640;
    this.pitch = topDown ? 90 : 58;
    this.setBankVisible(!topDown);
    const bounds = topDown ? COMPACT_BOUNDS : BOARD_BOUNDS;
    const dist = fitDistance(this.camera.aspect, this.camera.fov, this.pitch, bounds, topDown ? 1.0 : 1.2);
    const p = (this.pitch * Math.PI) / 180;
    const cz = (bounds.minZ + bounds.maxZ) / 2;
    this.camera.up.set(0, topDown ? 0 : 1, topDown ? -1 : 0);
    this.camera.position.set(0, Math.sin(p) * dist, cz + Math.cos(p) * dist);
    this.camera.lookAt(0, 0, cz);
    this.camera.updateProjectionMatrix();
    this.dirty = true;
    this.kick();
  }

  /** The 3D token row is hidden on phones (the DOM gem bar is the control there). */
  private setBankVisible(on: boolean) {
    this.gemInst.forEach((m) => (m.visible = on));
    this.gemHit.forEach((m) => (m.visible = on));
    this.gemRing.forEach((m, g) => (m.visible = on && this.ringOn.get(g) === true));
    this.bankVisible = on;
  }

  // ---- state sync -----------------------------------------------------------

  setInput(input: SceneInput) {
    const prev = this.input;
    this.input = input;
    const version = input.version;
    const animate = input.animate && prev !== null && version !== this.lastVersionAnimated;
    this.lastVersionAnimated = version;
    this.syncDecks(input.view);
    this.syncCards(input, animate);
    this.syncNobles(input, animate);
    this.syncGems(input, animate);
    this.applyHighlights();
    this.dirty = true;
    this.kick();
  }

  private syncDecks(view: PublicGameState) {
    for (const d of this.decks) {
      const n = view.deck_counts[d.tier - 1] ?? 0;
      const h = n === 0 ? 0.02 : snap(Math.min(0.5, 0.0625 * Math.ceil(n / 4)), 0.0625);
      d.mesh.scale.y = Math.max(h, 0.02);
      d.mesh.position.y = snap(d.mesh.scale.y / 2 - CARD_T / 2, 0.03125);
      d.mesh.visible = n > 0;
      d.label.position.y = d.mesh.scale.y + 0.05;
      if (n !== d.count) {
        d.count = n;
        const mat = d.label.material as THREE.MeshBasicMaterial;
        mat.map = this.tex.count(n);
        mat.needsUpdate = true;
        d.label.visible = true;
      }
    }
  }

  private makeCard(card: Card): CardObj {
    const mats = [this.sideMat, this.sideMat, new THREE.MeshBasicMaterial({ map: this.tex.card(card) }), new THREE.MeshBasicMaterial({ map: this.tex.back(card.tier) }), this.sideMat, this.sideMat];
    const mesh = new THREE.Mesh(this.cardGeo, mats);
    const glowMat = new THREE.MeshBasicMaterial({ color: this.pal.accent });
    const glow = new THREE.Mesh(this.glowGeo, glowMat);
    glow.position.y = -CARD_T * 0.3;
    glow.visible = false;
    const group = new THREE.Group();
    group.add(glow, mesh);
    const obj: CardObj = { group, mesh, glow, id: card.id, tier: card.tier, base: new THREE.Vector3(), lift: 0, glowColor: null };
    mesh.userData.pick = { kind: 'card', id: card.id, tier: card.tier } satisfies PickTarget;
    this.scene.add(group);
    return obj;
  }

  private disposeCard(obj: CardObj) {
    this.scene.remove(obj.group);
    (obj.mesh.material as THREE.Material[]).forEach((m) => m !== this.sideMat && m.dispose());
    (obj.glow.material as THREE.Material).dispose();
  }

  private eventAnchor(events: RuleEvent[], pred: (e: RuleEvent) => boolean, input: SceneInput): Vec2 | null {
    const e = events.find(pred);
    if (!e) return null;
    return seatAnchor(Number(e.player), input.mySeat, input.view.players.length);
  }

  private syncCards(input: SceneInput, animate: boolean) {
    const seen = new Set<number>();
    for (const tier of [1, 2, 3] as const) {
      (input.view.board[tier - 1] ?? []).forEach((card, slot) => {
        if (!card) return; // empty slot
        seen.add(card.id);
        const p = cardPos(tier, slot);
        let obj = this.cards.get(card.id);
        const target = new THREE.Vector3(p.x, 0, p.z);
        if (!obj) {
          obj = this.makeCard(card);
          this.cards.set(card.id, obj);
          obj.base.copy(target);
          if (animate) {
            const d = deckPos(tier);
            obj.group.position.set(d.x, 0.9, d.z);
            this.tween(obj.group, new THREE.Vector3(d.x, 0.9, d.z), target, 520, 5, 0.6, 140);
          } else obj.group.position.copy(target);
        } else if (!obj.base.equals(target)) {
          obj.base.copy(target);
          if (animate) this.tween(obj.group, obj.group.position.clone(), target, 360, 4, 0.25);
          else obj.group.position.copy(target);
        }
      });
    }
    for (const [id, obj] of [...this.cards]) {
      if (seen.has(id)) continue;
      this.cards.delete(id);
      const anchor = animate
        ? this.eventAnchor(input.events, (e) => (e.type === 'purchased' || e.type === 'reserved') && e.card === id, input)
        : null;
      if (anchor) {
        this.tween(obj.group, obj.group.position.clone(), new THREE.Vector3(anchor.x, 1.2, anchor.z), 600, 6, 1.5, 0, () => {
          this.disposeCard(obj);
        });
      } else this.disposeCard(obj);
    }
  }

  private makeNoble(n: Noble): THREE.Mesh {
    const geo = new THREE.BoxGeometry(NOBLE, CARD_T * 1.5, NOBLE);
    const mats = [this.sideMat, this.sideMat, new THREE.MeshBasicMaterial({ map: this.tex.noble(n) }), this.sideMat, this.sideMat, this.sideMat];
    const mesh = new THREE.Mesh(geo, mats);
    mesh.userData.pick = { kind: 'noble', id: n.id } satisfies PickTarget;
    mesh.userData.dispose = () => {
      geo.dispose();
      mats.forEach((m) => m !== this.sideMat && m.dispose());
    };
    this.scene.add(mesh);
    return mesh;
  }

  private syncNobles(input: SceneInput, animate: boolean) {
    const xs = nobleXs(input.view.nobles.length);
    const seen = new Set<number>();
    input.view.nobles.forEach((n, i) => {
      seen.add(n.id);
      let m = this.nobles.get(n.id);
      const target = new THREE.Vector3(xs[i]!, 0, NOBLE_Z);
      if (!m) {
        m = this.makeNoble(n);
        this.nobles.set(n.id, m);
        m.position.copy(target);
      } else if (!m.position.equals(target)) {
        if (animate) this.tween(m, m.position.clone(), target, 300, 4, 0.2);
        else m.position.copy(target);
      }
    });
    for (const [id, m] of [...this.nobles]) {
      if (seen.has(id)) continue;
      this.nobles.delete(id);
      const finish = () => {
        this.scene.remove(m);
        (m.userData.dispose as () => void)();
      };
      const anchor = animate ? this.eventAnchor(input.events, (e) => e.type === 'noble_visited' && e.noble === id, input) : null;
      if (anchor) this.tween(m, m.position.clone(), new THREE.Vector3(anchor.x, 1.2, anchor.z), 700, 6, 1.2, 0, finish);
      else finish();
    }
  }

  private pileHeights = new Map<Gem, number>();

  private syncGems(input: SceneInput, animate: boolean) {
    const m = new THREE.Matrix4();
    GEMS.forEach((gem, gi) => {
      const inst = this.gemInst.get(gem)!;
      const n = Math.min(GEM_CAP, input.view.bank[gem]);
      const x = gemX(gi);
      for (let i = 0; i < n; i++) {
        m.makeTranslation(x, snap(TOKEN_H / 2 + i * TOKEN_H, SNAP / 4), GEM_Z);
        inst.setMatrixAt(i, m);
      }
      inst.count = n;
      inst.instanceMatrix.needsUpdate = true;
      this.pileHeights.set(gem, n);
      const hit = this.gemHit.get(gem)!;
      hit.scale.y = Math.max(0.6, (n * TOKEN_H + 0.4) / 1.2);
      hit.position.y = (hit.scale.y * 1.2) / 2 - 0.1;
    });

    if (!animate) return;
    // flying tokens: bank → player for takes, player → bank for discards/payments
    const ev = input.events;
    const fly = (player: number, tokens: Tokens, toBank: boolean) => {
      const anchor = seatAnchor(player, input.mySeat, input.view.players.length);
      let k = 0;
      GEMS.forEach((gem, gi) => {
        const cnt = Math.min(3, tokens[gem] ?? 0);
        for (let i = 0; i < cnt; i++) {
          const bank = new THREE.Vector3(gemX(gi), 0.3 + i * 0.1, GEM_Z);
          const away = new THREE.Vector3(anchor.x + (k % 3) * 0.15, 1.1, anchor.z);
          this.flyToken(gem, toBank ? away : bank, toBank ? bank : away, 140 * k);
          k++;
        }
      });
    };
    for (const e of ev) {
      if (e.type === 'took_tokens') fly(Number(e.player), e.tokens as Tokens, false);
      else if (e.type === 'reserved' && e.gold_gained) fly(Number(e.player), { white: 0, blue: 0, green: 0, red: 0, black: 0, gold: 1 }, false);
      else if (e.type === 'discarded') fly(Number(e.player), e.tokens as Tokens, true);
      else if (e.type === 'purchased' && e.payment) fly(Number(e.player), e.payment as Tokens, true);
    }
  }

  private flyToken(gem: Gem, from: THREE.Vector3, to: THREE.Vector3, delay: number) {
    const mats = [new THREE.MeshLambertMaterial({ color: this.pal.gems[gem], flatShading: true }), new THREE.MeshBasicMaterial({ map: this.tex.token(gem) })];
    const mesh = new THREE.Mesh(this.tokenGeo, [mats[0]!, mats[1]!, mats[0]!]);
    mesh.position.copy(from);
    mesh.visible = delay === 0;
    this.scene.add(mesh);
    this.tween(mesh, from.clone(), to, 520, 6, 0.9, delay, () => {
      this.scene.remove(mesh);
      mats.forEach((m) => m.dispose());
    });
  }

  // ---- highlights -----------------------------------------------------------

  private applyHighlights() {
    const inp = this.input;
    if (!inp) return;
    for (const [id, obj] of this.cards) {
      const selected = inp.selection.cardId === id;
      const hovered = this.hover?.kind === 'card' && this.hover.id === id;
      const afford = inp.affordable.has(id);
      const focused = inp.focus?.kind === 'card' && inp.focus.id === id;
      obj.lift = selected ? 0.375 : focused ? 0.25 : hovered ? 0.125 : 0;
      const color = selected ? this.pal.accent : focused ? this.pal.text : afford ? this.pal.gems.green : hovered ? this.pal.primary : null;
      obj.glow.visible = color !== null;
      if (color && obj.glowColor !== color) {
        (obj.glow.material as THREE.MeshBasicMaterial).color.set(color);
        obj.glowColor = color;
      }
    }
    GEMS.forEach((gem) => {
      const ring = this.gemRing.get(gem)!;
      const selected = inp.selection.gems.includes(gem);
      const hovered = this.hover?.kind === 'gem' && this.hover.gem === gem;
      const takeable = inp.takeable.has(gem);
      this.ringOn.set(gem, selected || hovered || takeable);
      ring.visible = this.bankVisible && (selected || hovered || takeable);
      (ring.material as THREE.MeshBasicMaterial).color.set(selected ? this.pal.accent : hovered ? this.pal.primary : shade(this.pal.accent, -0.55));
      ring.scale.setScalar(selected ? 1.15 : 1);
      const n = this.pileHeights.get(gem) ?? 0;
      ring.position.y = 0.0;
      const hit = this.gemHit.get(gem)!;
      hit.userData.selected = selected;
      void n;
    });
    this.placeFocusFrame(inp.focus ?? null);
    // Selected deck is shown by lifting its stack slightly
    for (const d of this.decks) {
      const sel = inp.selection.deckTier === d.tier;
      d.mesh.position.x = deckPos(d.tier).x;
      d.mesh.position.z = deckPos(d.tier).z - (sel ? 0.125 : 0);
    }
  }

  private placeFocusFrame(target: PickTarget | null) {
    const f = this.focusFrame;
    let x = 0;
    let z = 0;
    let y = 0.1;
    if (target?.kind === 'card') {
      const c = this.cards.get(target.id);
      if (c) ({ x, z } = c.base);
      else target = null;
    } else if (target?.kind === 'deck') {
      const tier = target.tier;
      const d = this.decks.find((k) => k.tier === tier);
      if (d?.mesh.visible) {
        x = deckPos(d.tier).x;
        z = deckPos(d.tier).z;
        y = d.mesh.scale.y + 0.05;
      } else target = null;
    } else target = null;
    f.visible = target !== null;
    if (!target) return;
    const off = 0.0625; // frame centre line sits inside the gap between cards
    const t = 0.0625;
    const [top, bottom, left, right] = f.children as THREE.Mesh[];
    top!.scale.set(CARD_W + off * 2 + t, 0.03, t);
    top!.position.set(0, 0, -(CARD_H / 2 + off));
    bottom!.scale.copy(top!.scale);
    bottom!.position.set(0, 0, CARD_H / 2 + off);
    left!.scale.set(t, 0.03, CARD_H + off * 2 + t);
    left!.position.set(-(CARD_W / 2 + off), 0, 0);
    right!.scale.copy(left!.scale);
    right!.position.set(CARD_W / 2 + off, 0, 0);
    f.position.set(snap(x), y, snap(z));
  }

  // ---- animation ------------------------------------------------------------

  private tween(obj: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, dur: number, steps: number, arc = 0, delay = 0, onDone?: () => void) {
    this.tweens = this.tweens.filter((t) => t.obj !== obj);
    this.tweens.push({ obj, from, to, start: performance.now(), dur, steps, arc, onDone, delay });
    this.kick();
  }

  isAnimating(): boolean {
    return this.tweens.length > 0;
  }

  private stepTweens(now: number): boolean {
    let changed = false;
    for (const t of [...this.tweens]) {
      const el = now - t.start - t.delay;
      if (el < 0) continue;
      t.obj.visible = true;
      const p = stepped(el / t.dur, t.steps);
      const pos = t.from.clone().lerp(t.to, p);
      pos.y += Math.sin(p * Math.PI) * t.arc;
      t.obj.position.set(snap(pos.x), snap(pos.y, SNAP / 2), snap(pos.z));
      changed = true;
      if (el >= t.dur) {
        t.obj.position.copy(t.to);
        this.tweens = this.tweens.filter((x) => x !== t);
        t.onDone?.();
      }
    }
    // hover/selection lift (snapped)
    for (const obj of this.cards.values()) {
      if (this.tweens.some((t) => t.obj === obj.group)) continue;
      const y = snap(obj.base.y + obj.lift, SNAP / 2);
      if (obj.group.position.y !== y) {
        obj.group.position.y = y;
        changed = true;
      }
    }
    return changed;
  }

  private kick() {
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
  }

  private loop = (now: number) => {
    this.raf = 0;
    if (this.disposed) return;
    const step = Math.floor(now / (1000 / STEP_FPS));
    if (step !== this.lastStep || this.dirty) {
      this.lastStep = step;
      const moved = this.stepTweens(performance.now());
      if (moved || this.dirty) {
        this.renderer.render(this.scene, this.camera);
        this.dirty = false;
      }
    }
    if (this.tweens.length > 0) this.kick();
  };

  /** Force a synchronous render (tests / screenshots). */
  renderNow() {
    this.stepTweens(performance.now());
    this.renderer.render(this.scene, this.camera);
  }

  // ---- picking --------------------------------------------------------------

  private pickables(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    this.cards.forEach((c) => out.push(c.mesh));
    this.nobles.forEach((n) => out.push(n));
    this.decks.forEach((d) => d.mesh.visible && out.push(d.mesh));
    if (this.bankVisible) this.gemHit.forEach((h) => out.push(h));
    return out;
  }

  pick(clientX: number, clientY: number): PickTarget | null {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -(((clientY - r.top) / r.height) * 2 - 1));
    _ray.setFromCamera(ndc, this.camera);
    const hits = _ray.intersectObjects(this.pickables(), false);
    for (const h of hits) {
      const t = h.object.userData.pick as PickTarget | undefined;
      if (t) return t;
    }
    return null;
  }

  /** Projects a pick target to viewport coordinates (for DOM overlays / tests). */
  screenPosition(target: PickTarget): { x: number; y: number } | null {
    let obj: THREE.Object3D | undefined;
    if (target.kind === 'card') obj = this.cards.get(target.id)?.mesh;
    else if (target.kind === 'gem') obj = this.gemHit.get(target.gem);
    else if (target.kind === 'noble') obj = this.nobles.get(target.id);
    else obj = this.decks.find((d) => d.tier === target.tier)?.mesh;
    if (!obj) return null;
    const v = new THREE.Vector3();
    obj.getWorldPosition(v);
    v.project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  private attachPointer() {
    let down: { x: number; y: number; id: number; t: number } | null = null;
    const c = this.canvas;
    c.style.touchAction = 'manipulation';
    c.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, id: e.pointerId, t: performance.now() };
    });
    c.addEventListener('pointerup', (e) => {
      if (!down || down.id !== e.pointerId) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved > 10) return;
      const t = this.pick(e.clientX, e.clientY);
      if (t) this.onPick(t);
    });
    c.addEventListener('pointercancel', () => (down = null));
    c.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const t = this.pick(e.clientX, e.clientY);
      const same = JSON.stringify(t) === JSON.stringify(this.hover);
      if (same) return;
      this.hover = t;
      c.style.cursor = t ? 'pointer' : 'default';
      this.onHover(t);
      this.applyHighlights();
      this.dirty = true;
      this.kick();
    });
    c.addEventListener('pointerleave', () => {
      if (!this.hover) return;
      this.hover = null;
      this.applyHighlights();
      this.dirty = true;
      this.kick();
    });
  }

  // ---- teardown -------------------------------------------------------------

  dispose() {
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.cards.forEach((c) => this.disposeCard(c));
    this.nobles.forEach((n) => (n.userData.dispose as () => void)());
    this.cards.clear();
    this.nobles.clear();
    this.disposables.forEach((d) => d.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
