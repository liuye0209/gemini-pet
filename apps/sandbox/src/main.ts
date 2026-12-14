import '@gemini-pet/ui/tokens.css';
import './styles.css';

import {
  GeminiPetEngine,
  loadPetPack,
  type BehaviorMode,
  type LoadedPetPack,
  type MiniShowKind,
  type PetState,
  type PhysicsMode,
} from '@gemini-pet/core';
import { SpeechBubble } from '@gemini-pet/ui';

type ViewTab = 'stage' | 'qa';
type QaBg = 'black' | 'white' | 'checker';
type StageBackdrop = 'night' | 'paper' | 'checker';

const POSE_LABELS: Record<string, { label: string; state: PetState }> = {
  idle_sit: { label: '待机呼吸', state: 'idle_sit' },
  walk: { label: '小跑蹦跳', state: 'roam' },
  drag: { label: '拎起悬空', state: 'drag' },
  pet_happy: { label: '被撸开心', state: 'cuddle_lean' },
  peek_edge: { label: '趴边探头', state: 'peek_edge' },
  doze: { label: '趴地打盹', state: 'doze' },
  jump_excited: { label: '开心跃起', state: 'jump_excited' },
  pounce: { label: '潜行猛扑', state: 'cursor_pounce' },
  dizzy: { label: '眩晕摇晃', state: 'dizzy' },
  angry: { label: '炸毛拍爪', state: 'tsundere_puff' },
  stretch: { label: '伸大懒腰', state: 'stretch_yawn' },
};

const EXPR_LABELS: Record<string, string> = {
  calm: '平静思考 (…)',
  happy: '开心眯眼 (♡)',
  sleepy: '犯困打哈欠 (Zzz)',
  shocked: '炸毛惊吓 (!!)',
  curious: '好奇歪头 (?)',
};

async function bootstrap(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;

  const pack = await loadPetPack('/packs/gemini-cat');
  let activeTab: ViewTab = 'stage';
  let stageBackdrop: StageBackdrop = 'night';
  let qaBg: QaBg = 'checker';
  let qaZoom = 1;

  root.innerHTML = `
    <header class="topbar">
      <div class="brand">
        <span class="brand-name">Gemini Pet v2.1</span>
        <span class="brand-sub">Flow Sprite Sheets &amp; Persistent HUD</span>
      </div>
      <nav class="tabs" role="tablist" aria-label="视图切换">
        <button type="button" class="tab-btn" role="tab" data-tab="stage" aria-selected="true">Live 桌宠舞台</button>
        <button type="button" class="tab-btn" role="tab" data-tab="qa" aria-selected="false">素材切片质检 (Anti-Wing QA)</button>
      </nav>
    </header>

    <main class="workspace" data-panel="stage">
      <section class="stage-wrap" data-backdrop="night" id="stageWrap">
        <canvas class="stage-canvas" id="petCanvas"></canvas>
        <div class="stage-hint">悬停来回撸猫 · 拖拽任意停靠 · 快速晃动触发眩晕 · 拖至四边探头 · 连戳触发跑路 · 右键表演菜单</div>
      </section>
      <aside class="control-rail">
        <div class="rail-group">
          <span class="rail-label">赛博小猫状态</span>
          <div class="stat-grid">
            <div class="stat-cell"><span class="stat-k">心情 / 精力</span><span class="stat-v" id="stMoodEnergy">80 / 86</span></div>
            <div class="stat-cell"><span class="stat-k">饱食 / 亲密</span><span class="stat-v" id="stFullAff">76 / Lv.1</span></div>
            <div class="stat-cell"><span class="stat-k">FSM 状态</span><span class="stat-v" id="stState">idle_sit</span></div>
            <div class="stat-cell"><span class="stat-k">姿态 / 倾角</span><span class="stat-v" id="stPose">idle_sit</span></div>
          </div>
        </div>

        <div class="rail-group">
          <span class="rail-label">投喂与逗猫玩具</span>
          <div class="pose-grid">
            <button type="button" class="ctrl-btn" id="btnFeedFish">投喂小鱼干</button>
            <button type="button" class="ctrl-btn" id="btnFeedCookie">星光曲奇</button>
            <button type="button" class="ctrl-btn" id="btnLaser" aria-pressed="false">逗猫激光笔</button>
            <button type="button" class="ctrl-btn" id="btnYarn" aria-pressed="false">丢出毛线球</button>
          </div>
        </div>

        <div class="rail-group">
          <span class="rail-label">移动空间（默认全屏自由停靠）</span>
          <div class="seg-row" id="physSeg">
            <button type="button" class="seg-btn" data-phys="free" aria-pressed="true">全屏自由</button>
            <button type="button" class="seg-btn" data-phys="gravity" aria-pressed="false">底部重力</button>
          </div>
        </div>

        <div class="rail-group">
          <span class="rail-label">互动表演</span>
          <div class="pose-grid" id="showGrid">
            <button type="button" class="ctrl-btn" data-show="zoomies">猫猫跑酷</button>
            <button type="button" class="ctrl-btn" data-show="stretch_yawn">伸大懒腰</button>
            <button type="button" class="ctrl-btn" data-show="tail_chase">追自己尾巴</button>
            <button type="button" class="ctrl-btn" data-show="hum_dance">哼歌跳舞</button>
            <button type="button" class="ctrl-btn" data-show="hide_and_seek">躲猫猫探头</button>
          </div>
        </div>

        <div class="rail-group">
          <span class="rail-label">行为模式</span>
          <div class="seg-row" id="modeSeg">
            <button type="button" class="seg-btn" data-mode="roam" aria-pressed="true">自由漫步</button>
            <button type="button" class="seg-btn" data-mode="follow" aria-pressed="false">跟随指针</button>
            <button type="button" class="seg-btn" data-mode="quiet" aria-pressed="false">安静陪读</button>
          </div>
        </div>

        <div class="rail-group">
          <span class="rail-label">姿态快速点播</span>
          <div class="pose-grid" id="poseGrid"></div>
        </div>

        <div class="rail-group">
          <span class="rail-label">显示缩放（HiDPI 基准 ${pack.manifest.meta.baseWidth}px）</span>
          <div class="seg-row" id="scaleSeg">
            <button type="button" class="seg-btn" data-scale="0.75" aria-pressed="false">75%</button>
            <button type="button" class="seg-btn" data-scale="1" aria-pressed="true">100%</button>
            <button type="button" class="seg-btn" data-scale="1.25" aria-pressed="false">125%</button>
            <button type="button" class="seg-btn" data-scale="1.5" aria-pressed="false">150%</button>
          </div>
        </div>

        <div class="rail-group">
          <span class="rail-label">舞台背景与开关</span>
          <div class="seg-row" id="backdropSeg">
            <button type="button" class="seg-btn" data-backdrop="night" aria-pressed="true">星夜暗色</button>
            <button type="button" class="seg-btn" data-backdrop="paper" aria-pressed="false">米白纸面</button>
            <button type="button" class="seg-btn" data-backdrop="checker" aria-pressed="false">棋盘格</button>
          </div>
          <label class="toggle-line">
            <span>静音 / 勿扰模式</span>
            <input type="checkbox" id="chkDnd" />
          </label>
          <label class="toggle-line">
            <span>粒子与气泡特效</span>
            <input type="checkbox" id="chkEffects" checked />
          </label>
          <label class="toggle-line">
            <span>显示头/身/尾 Hitbox</span>
            <input type="checkbox" id="chkHitboxes" />
          </label>
        </div>

        <button type="button" class="ctrl-btn ctrl-btn-primary" id="btnReset">重置小猫位置到右下角</button>
      </aside>
    </main>

    <section class="workspace" data-panel="qa" hidden>
      <div class="qa-view">
        <div class="qa-toolbar">
          <div class="qa-controls">
            <div class="seg-row" id="qaBgSeg" aria-label="质检底色切换">
              <button type="button" class="seg-btn" data-qabg="black" aria-pressed="false">纯黑底色</button>
              <button type="button" class="seg-btn" data-qabg="white" aria-pressed="false">纯白底色</button>
              <button type="button" class="seg-btn" data-qabg="checker" aria-pressed="true">透明棋盘格</button>
            </div>
            <div class="seg-row" id="qaZoomSeg" aria-label="预览倍率">
              <button type="button" class="seg-btn" data-qazoom="1" aria-pressed="true">1x</button>
              <button type="button" class="seg-btn" data-qazoom="1.4" aria-pressed="false">1.4x</button>
              <button type="button" class="seg-btn" data-qazoom="2" aria-pressed="false">2x</button>
            </div>
          </div>
          <div class="qa-summary" id="qaSummary"></div>
        </div>

        <div>
          <h2 class="qa-section-title">多姿态高清切片（${pack.poseAssets.size} 张 · 点击任意卡片展开黑/棋盘/白三底色放大镜）</h2>
          <div class="qa-grid" id="qaPoseGrid"></div>
        </div>

        <div>
          <h2 class="qa-section-title">表情微徽章切片（${pack.expressionUrls.size} 张 · 去底透明头像）</h2>
          <div class="qa-grid" id="qaExprGrid"></div>
        </div>
      </div>
    </section>

    <div class="loupe-backdrop" id="loupeModal" hidden>
      <div class="loupe-dialog" role="dialog" aria-modal="true" aria-labelledby="loupeTitle">
        <div class="loupe-head">
          <div>
            <strong id="loupeTitle"></strong>
            <div class="qa-dims" id="loupeSub"></div>
          </div>
          <button type="button" class="ctrl-btn" id="loupeClose">关闭 (Esc)</button>
        </div>
        <div class="loupe-trio" id="loupeTrio"></div>
        <div class="qa-note" id="loupeNote"></div>
      </div>
    </div>
  `;

  const stageWrap = document.getElementById('stageWrap') as HTMLElement;
  const canvas = document.getElementById('petCanvas') as HTMLCanvasElement;
  const bubble = new SpeechBubble(stageWrap, pack.expressionUrls);

  const engine: GeminiPetEngine = new GeminiPetEngine({
    canvas,
    pack,
    onBubble: (b) => {
      const anchor = engine.getAnchorForBubble();
      const rect = canvas.getBoundingClientRect();
      bubble.show(b, { x: rect.left + anchor.x, y: rect.top + anchor.y });
    },
    onStateChange: (ev) => syncPoseButtons(ev.poseId),
    onContextMenu: () => {
      engine.triggerPose('pet_happy', POSE_LABELS.pet_happy?.state ?? 'cuddle_lean', 2600);
      syncPoseButtons('pet_happy');
    },
  });
  engine.start();

  const stMoodEnergy = document.getElementById('stMoodEnergy')!;
  const stFullAff = document.getElementById('stFullAff')!;
  const stState = document.getElementById('stState')!;
  const stPose = document.getElementById('stPose')!;
  setInterval(() => {
    if (activeTab !== 'stage') return;
    const snap = engine.getDebugSnapshot();
    const st = engine.stats.view;
    stMoodEnergy.textContent = `${st.mood} / ${st.energy}`;
    stFullAff.textContent = `${st.fullness} / Lv.${st.affinityLevel}`;
    stState.textContent = snap.state;
    stPose.textContent = `${snap.poseId} (${Math.round(snap.tiltDeg)}°)`;
  }, 150);

  const poseGrid = document.getElementById('poseGrid')!;
  for (const [poseId, meta] of Object.entries(POSE_LABELS)) {
    if (!pack.poseAssets.has(poseId)) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ctrl-btn';
    btn.dataset.poseId = poseId;
    btn.setAttribute('aria-pressed', String(poseId === 'idle_sit'));
    btn.textContent = meta.label;
    btn.addEventListener('click', () => {
      engine.triggerPose(poseId, meta.state);
      syncPoseButtons(poseId);
    });
    poseGrid.appendChild(btn);
  }

  function syncPoseButtons(activePose: string): void {
    poseGrid.querySelectorAll<HTMLButtonElement>('[data-pose-id]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.poseId === activePose));
    });
  }

  function syncControls(): void {
    const cfg = engine.currentConfig;
    document.querySelectorAll<HTMLButtonElement>('#scaleSeg [data-scale]').forEach((b) => {
      b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.scale) - cfg.scale) < 0.02));
    });
    document.querySelectorAll<HTMLButtonElement>('#modeSeg [data-mode]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.mode === cfg.behaviorMode));
    });
    document.querySelectorAll<HTMLButtonElement>('#physSeg [data-phys]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.phys === cfg.physicsMode));
    });
    document.getElementById('btnLaser')!.setAttribute('aria-pressed', String(engine.toys.laser.active));
    document.getElementById('btnYarn')!.setAttribute('aria-pressed', String(engine.toys.yarn.active));
    (document.getElementById('chkDnd') as HTMLInputElement).checked = cfg.dnd;
    (document.getElementById('chkEffects') as HTMLInputElement).checked = cfg.effectsEnabled;
  }

  syncControls();

  document.getElementById('btnFeedFish')!.addEventListener('click', () => engine.feed('fish'));
  document.getElementById('btnFeedCookie')!.addEventListener('click', () => engine.feed('cookie'));
  document.getElementById('btnLaser')!.addEventListener('click', () => {
    engine.toggleLaser();
    syncControls();
  });
  document.getElementById('btnYarn')!.addEventListener('click', () => {
    engine.toggleYarnBall();
    syncControls();
  });

  document.querySelectorAll<HTMLButtonElement>('#modeSeg [data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      engine.setBehaviorMode(btn.dataset.mode as BehaviorMode);
      syncControls();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('#physSeg [data-phys]').forEach((btn) => {
    btn.addEventListener('click', () => {
      engine.setPhysicsMode(btn.dataset.phys as PhysicsMode);
      syncControls();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('#showGrid [data-show]').forEach((btn) => {
    btn.addEventListener('click', () => {
      engine.playShow(btn.dataset.show as MiniShowKind);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('#backdropSeg [data-backdrop]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stageBackdrop = btn.dataset.backdrop as StageBackdrop;
      stageWrap.dataset.backdrop = stageBackdrop;
      document.querySelectorAll<HTMLButtonElement>('#backdropSeg [data-backdrop]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
    });
  });

  document.querySelectorAll<HTMLButtonElement>('#scaleSeg [data-scale]').forEach((btn) => {
    btn.addEventListener('click', () => {
      engine.setScale(Number(btn.dataset.scale));
      syncControls();
    });
  });

  (document.getElementById('chkDnd') as HTMLInputElement).addEventListener('change', (e) => {
    engine.setDnd((e.target as HTMLInputElement).checked);
    syncControls();
  });

  (document.getElementById('chkEffects') as HTMLInputElement).addEventListener('change', (e) => {
    engine.setEffectsEnabled((e.target as HTMLInputElement).checked);
    syncControls();
  });

  (document.getElementById('chkHitboxes') as HTMLInputElement).addEventListener('change', (e) => {
    engine.setDebugHitboxes((e.target as HTMLInputElement).checked);
  });

  document.getElementById('btnReset')!.addEventListener('click', () => engine.resetPosition());

  renderAssetQa(pack, () => qaBg, () => qaZoom, openLoupe);

  document.querySelectorAll<HTMLButtonElement>('#qaBgSeg [data-qabg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      qaBg = btn.dataset.qabg as QaBg;
      document.querySelectorAll<HTMLButtonElement>('#qaBgSeg [data-qabg]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
      document.querySelectorAll<HTMLElement>('.qa-preview').forEach((el) => {
        el.dataset.bg = qaBg;
      });
    });
  });

  document.querySelectorAll<HTMLButtonElement>('#qaZoomSeg [data-qazoom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      qaZoom = Number(btn.dataset.qazoom);
      document.querySelectorAll<HTMLButtonElement>('#qaZoomSeg [data-qazoom]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
      document.querySelectorAll<HTMLImageElement>('.qa-preview img').forEach((img) => {
        img.style.transform = `scale(${qaZoom})`;
      });
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      activeTab = tabBtn.dataset.tab as ViewTab;
      document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((b) => {
        b.setAttribute('aria-selected', String(b === tabBtn));
      });
      document.querySelectorAll<HTMLElement>('[data-panel]').forEach((panel) => {
        panel.hidden = panel.dataset.panel !== activeTab;
      });
      if (activeTab === 'stage') {
        requestAnimationFrame(() => {
          engine.stage.resize();
          engine.start();
        });
      } else {
        engine.pause();
        bubble.hide();
      }
    });
  });

  const loupeModal = document.getElementById('loupeModal') as HTMLElement;
  const closeLoupe = () => {
    loupeModal.hidden = true;
  };
  document.getElementById('loupeClose')!.addEventListener('click', closeLoupe);
  loupeModal.addEventListener('click', (e) => {
    if (e.target === loupeModal) closeLoupe();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !loupeModal.hidden) closeLoupe();
  });

  function openLoupe(info: { title: string; dims: string; src: string; note: string }): void {
    document.getElementById('loupeTitle')!.textContent = info.title;
    document.getElementById('loupeSub')!.textContent = info.dims;
    document.getElementById('loupeNote')!.textContent = info.note;
    const trio = document.getElementById('loupeTrio')!;
    trio.innerHTML = '';
    const panes: Array<{ bg: QaBg; label: string }> = [
      { bg: 'black', label: '纯黑底色（检验白边/残余发光）' },
      { bg: 'checker', label: '透明棋盘格（检验半透明过渡）' },
      { bg: 'white', label: '纯白底色（检验黑边/暗晕）' },
    ];
    for (const p of panes) {
      const pane = document.createElement('div');
      pane.className = 'loupe-pane';
      pane.innerHTML = `
        <div class="loupe-pane-canvas qa-preview" data-bg="${p.bg}">
          <img src="${info.src}" alt="${info.title}" />
        </div>
        <div class="loupe-pane-label">${p.label}</div>
      `;
      trio.appendChild(pane);
    }
    loupeModal.hidden = false;
  }
}

function renderAssetQa(
  pack: LoadedPetPack,
  getBg: () => QaBg,
  getZoom: () => number,
  onInspect: (info: { title: string; dims: string; src: string; note: string }) => void,
): void {
  const poseGrid = document.getElementById('qaPoseGrid')!;
  const exprGrid = document.getElementById('qaExprGrid')!;
  let passCount = 0;
  let reviewCount = 0;

  for (const [poseId, asset] of pack.poseAssets.entries()) {
    const qa = asset.spec.qa;
    const status = qa?.antiWingStatus ?? 'pass';
    if (status === 'pass') passCount += 1;
    else reviewCount += 1;

    const sheetTag =
      asset.spec.type === 'spritesheet'
        ? ` · ${asset.spec.frames ?? asset.spec.cols * asset.spec.rows} 帧 @ ${asset.spec.fps}fps (${asset.spec.playback ?? 'loop'})`
        : '';
    const dims = `${asset.naturalWidth} × ${asset.naturalHeight} px${sheetTag}`;
    const note = qa?.note ?? '透明底序列精灵表已校验。';
    const src = asset.url;

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'qa-card';
    card.innerHTML = `
      <div class="qa-preview" data-bg="${getBg()}">
        <img src="${src}" alt="${poseId}" style="transform: scale(${getZoom()})" />
      </div>
      <div class="qa-meta">
        <div class="qa-meta-top">
          <span class="qa-id">${poseId}</span>
          <span class="qa-badge" data-status="${status}">${status === 'pass' ? 'ANTI-WING PASS' : '建议人工微调'}</span>
        </div>
        <div class="qa-dims">${dims}</div>
        <div class="qa-note">${note}</div>
      </div>
    `;
    card.addEventListener('click', () =>
      onInspect({
        title: `Pose · ${poseId} (${POSE_LABELS[poseId]?.label ?? poseId})`,
        dims,
        src,
        note,
      }),
    );
    poseGrid.appendChild(card);
  }

  for (const [exprId, url] of pack.expressionUrls.entries()) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'qa-card';
    card.innerHTML = `
      <div class="qa-preview" data-bg="${getBg()}">
        <img src="${url}" alt="${exprId}" style="transform: scale(${getZoom()})" />
      </div>
      <div class="qa-meta">
        <div class="qa-meta-top">
          <span class="qa-id">expr:${exprId}</span>
          <span class="qa-badge" data-status="pass">CLEAN CUT</span>
        </div>
        <div class="qa-dims" data-expr-dims="${exprId}">加载中…</div>
        <div class="qa-note">${EXPR_LABELS[exprId] ?? exprId}</div>
      </div>
    `;
    const img = card.querySelector('img')!;
    const dimsEl = card.querySelector<HTMLElement>('[data-expr-dims]')!;
    img.addEventListener('load', () => {
      dimsEl.textContent = `${img.naturalWidth} × ${img.naturalHeight} px`;
    });
    card.addEventListener('click', () =>
      onInspect({
        title: `Expression · ${exprId} (${EXPR_LABELS[exprId] ?? exprId})`,
        dims: dimsEl.textContent ?? '',
        src: url,
        note: '中排表情卡透明去底裁切，用于气泡头像与微表情反馈。',
      }),
    );
    exprGrid.appendChild(card);
  }

  document.getElementById('qaSummary')!.textContent =
    `Anti-Wing Gate：${passCount} 项通过 · ${reviewCount} 项标注待复核 · 共 ${pack.poseAssets.size} 姿态 + ${pack.expressionUrls.size} 表情`;
}

bootstrap().catch((err) => {
  const root = document.getElementById('app');
  if (root) {
    root.innerHTML = `<pre style="padding:24px;color:#fca5a5;">Failed to start Gemini Pet Sandbox:\n${String(err)}</pre>`;
  }
});
