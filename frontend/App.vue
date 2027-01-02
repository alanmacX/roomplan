<template>
<main class="sheet">
  <div class="workspace">
    <!-- Left Stage: Continuous 3D/2D WebGL Viewport + Floating visionOS Ornaments -->
    <section class="stage-shell" aria-label="空间视图">
      <div id="skyBackdrop" class="sky-backdrop" aria-hidden="true">
        <div class="sky-celestial" id="skyCelestial"></div>
        <div class="sky-stars"></div>
        <div class="sky-clouds"><span class="cloud c1"></span><span class="cloud c2"></span><span class="cloud c3"></span></div>
        <div class="sky-rain"></div>
        <div class="sky-haze"></div>
      </div>
      <div class="viewport" id="viewport" aria-label="2D 与 3D 连续视图">
        <img id="fallback" src="/assets/apple-roomplan/original-perspective.png" alt="客厅预览" hidden>
        <p id="renderError" class="render-error" role="status" hidden>无法启动 3D 渲染</p>
        <svg id="editOverlay" class="edit-overlay" hidden></svg>
      </div>

      <!-- Top-Left Viewport & Circular Watch Complications -->
      <div class="stage-top-left">
        <div class="view-tools glass" role="toolbar" aria-label="视角">
          <div class="view-switch" role="group" aria-label="维度">
            <button id="orbitView" type="button" aria-pressed="true">3D</button>
            <button id="topView" type="button" aria-pressed="false">2D</button>
          </div>
        </div>
        <div class="hud-pop-wrap">
          <button type="button" class="watch-comp glass" id="outdoorWeatherComp" aria-label="室外天气" aria-expanded="false">
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <defs>
                <linearGradient id="outArcGrad" x1="0%" y1="100%" x2="100%" y2="100%">
                  <stop offset="0%" stop-color="#38bdf8"/>
                  <stop offset="100%" stop-color="#fbbf24"/>
                </linearGradient>
              </defs>
              <path class="watch-track" d="M 7.74 30.28 A 16 16 0 1 1 32.26 30.28"/>
              <path class="watch-out-arc" d="M 7.74 30.28 A 16 16 0 1 1 32.26 30.28" stroke="url(#outArcGrad)"/>
              <circle id="outdoorTempDot" class="watch-dot" cx="20.0" cy="4.0" r="2.5"/>
            </svg>
            <span id="outdoorTempVal" class="watch-comp-val">24°</span>
            <span id="outdoorWeatherLbl" class="watch-comp-lbl">多云</span>
          </button>
          <div id="weatherPop" class="hud-pop glass" hidden>
            <div class="hud-pop-head">
              <span class="hud-pop-title">室外</span>
              <strong id="weatherPopTemp" class="hud-pop-val">多云 24°</strong>
              <button type="button" id="twSyncWeatherBtn" class="hud-mini-btn">同步</button>
            </div>
            <div class="tw-pills" id="twWeatherBtns">
              <button type="button" data-w="晴">晴</button>
              <button type="button" data-w="多云">多云</button>
              <button type="button" data-w="雨">雨</button>
              <button type="button" data-w="雾霾">雾霾</button>
            </div>
          </div>
        </div>
        <div class="hud-pop-wrap indoor-comp-group">
          <button type="button" class="watch-comp glass" id="indoorTempComp" aria-label="室内温度" aria-expanded="false">
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <defs>
                <linearGradient id="tempArcGrad" x1="0%" y1="100%" x2="100%" y2="100%">
                  <stop offset="0%" stop-color="#38bdf8"/>
                  <stop offset="50%" stop-color="#34d399"/>
                  <stop offset="100%" stop-color="#f97316"/>
                </linearGradient>
              </defs>
              <path class="watch-track" d="M 7.74 30.28 A 16 16 0 1 1 32.26 30.28"/>
              <path class="watch-temp-arc" d="M 7.74 30.28 A 16 16 0 1 1 32.26 30.28" stroke="url(#tempArcGrad)"/>
              <circle id="indoorTempDot" class="watch-dot" cx="12.0" cy="14.0" r="2.5"/>
            </svg>
            <span id="indoorTempVal" class="watch-comp-val">16°</span>
            <span class="watch-comp-lbl">室内</span>
          </button>
          <button type="button" class="watch-comp glass" id="indoorHumComp" aria-label="室内湿度" aria-expanded="false">
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <path class="watch-track" d="M 7.74 30.28 A 16 16 0 1 1 32.26 30.28"/>
              <path id="indoorHumArc" class="watch-hum-arc" d="M 7.74 30.28 A 16 16 0 1 1 32.26 30.28" stroke-dasharray="72.61" stroke-dashoffset="28.32"/>
            </svg>
            <span id="indoorHumVal" class="watch-comp-val">61%</span>
            <span class="watch-comp-lbl">湿度</span>
          </button>
          <div id="indoorPop" class="hud-pop glass" hidden>
            <div class="in-pop-grid">
              <div class="in-pop-cell"><span>室温</span><strong id="inPopTemp">16.2°</strong></div>
              <div class="in-pop-cell"><span>湿度</span><strong id="inPopHum">61%</strong></div>
              <div class="in-pop-cell"><span>PM2.5</span><strong id="inPopPm25">36</strong></div>
              <div class="in-pop-cell"><span>照度</span><strong id="inPopLux">110 lx</strong></div>
            </div>
          </div>
        </div>
      </div>

      <!-- Bottom-Center Floating Assistant Island -->
      <div id="assistantIsland" class="assistant-island">
        <div id="replyBubble" class="siri-card glass" hidden></div>
        <div id="slashMenu" class="slash-menu glass" role="listbox" aria-label="快捷命令" hidden></div>
        <form id="butlerForm" class="ask-bar glass">
          <button id="askModeChip" type="button" class="ask-mode-chip" title="点击或按退格取消模式" hidden></button>
          <input id="butlerInput" type="text" placeholder="你好！输入 / 查看快捷命令" autocomplete="off">
          <button type="submit" class="ask-send-btn" aria-label="发送">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
          </button>
        </form>
        <input type="file" id="camUploadInput" accept="image/*" hidden>
      </div>
    </section>

    <!-- Right Rail: Avatar + Time Top Bar + Floating Apple Home Control + Notification Dock -->
    <div class="right-rail">
      <div class="rail-top-bar">
        <div id="userHeroDock" class="user-hero-dock" hidden>
          <div id="userHeroPeers" class="user-hero-peers" role="listbox" aria-label="家庭成员"></div>
          <div id="userHeroStrip" class="user-hero-strip" role="group" aria-label="切换家庭成员">
            <button id="activeUserBtn" type="button" class="user-hero-btn" aria-haspopup="listbox" aria-expanded="false"></button>
          </div>
        </div>
        <div class="time-dock-wrap hud-pop-wrap">
          <button type="button" class="time-pill glass" id="timePillBtn" aria-label="时间" aria-expanded="false">
            <span id="clockText">15:30</span>
          </button>
        </div>
      </div>
      <div id="timeDock" class="time-dock" aria-hidden="true">
        <div class="time-dock-inner">
          <div id="timePop" class="time-dock-card glass">
            <div class="hud-pop-head">
              <strong id="twClockBig" class="hud-pop-clock">15:30</strong>
              <button type="button" id="twLiveBtn" class="hud-mini-btn">实时</button>
            </div>
            <input id="twHourRange" class="tw-slider" type="range" min="0" max="23.9" step="0.1" value="15.5" aria-label="时间">
            <div class="tw-marks"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
          </div>
        </div>
      </div>
      <aside id="homeControlPanel" class="details glass" aria-label="家庭控制">
        <header class="panel-top">
          <button id="homeMenuBtn" type="button" class="home-picker" aria-haspopup="listbox" aria-expanded="false">
            <span id="homeTitleText">我的家</span>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
          </button>
          <div class="panel-top-right">
            <button id="manageBtn" type="button" class="manage-entry-btn">家庭管理</button>
            <button id="guestExitTopBtn" type="button" class="manage-entry-btn" hidden>退出访客</button>
            <button id="moreMenuBtn" type="button" class="more-btn" aria-label="更多选项" aria-haspopup="listbox" aria-expanded="false">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
            </button>
          </div>
        </header>

        <!-- Scenes: Clean 4-pill Segmented Strip -->
        <div class="scene-bar" id="sceneStrip" role="group" aria-label="场景"></div>

        <!-- Rooms: Clean 4-column Symmetrical Grid + Adjacent Links -->
        <section class="panel-block" aria-label="房间">
          <div class="room-grid" id="roomList" role="tablist"></div>
          <div id="adjacent" class="adjacent-row" hidden>
            <span>通往</span>
            <div id="roomLinks" class="adjacent-links"></div>
          </div>
        </section>

        <!-- Accessories: Clean 2-Column Tiles + Direct Tactile Control -->
        <section class="panel-block" aria-label="设备">
          <p class="quiet-status" id="bulbNotice" role="status"></p>
          <div class="acc-grid" id="deviceChips" role="group" aria-label="设备"></div>
          <div id="deviceControls" class="ctrl-area"></div>
          <!-- Guest Mode: Collapsible Restricted / Privacy Devices (Native Tiles & Request Controls) -->
          <div id="guestRestrictedSection" class="guest-priv-fold" aria-label="受限设备" hidden></div>
        </section>
      </aside>

      <!-- Right-Rail 2D Spatial Edit Panel (Replaces normal control panel during editing) -->
      <aside id="spatialEditPanel" class="details glass spatial-edit-panel" aria-label="编辑户型" hidden>
        <header class="panel-top">
          <h3 class="edit-panel-title">编辑户型</h3>
          <button type="button" id="editDoneBtn" class="edit-done-btn">完成</button>
        </header>
        <div id="spatialEditTools" class="edit-seg" role="group" aria-label="编辑工具">
          <button type="button" data-edit-tool="select" aria-pressed="true">选择</button>
          <button type="button" data-edit-tool="wall" aria-pressed="false">画墙</button>
          <button type="button" data-edit-tool="place" aria-pressed="false">布放</button>
        </div>
        <section id="editSelectBody" class="panel-block edit-body">
          <div id="editSelEmpty" class="edit-empty-hint">未选中设备</div>
          <div id="editSelCard" class="edit-sel-card" hidden>
            <div class="edit-sel-head">
              <strong id="editSelName">设备</strong>
              <span id="editSelMeta" class="edit-sel-meta">0°</span>
            </div>
            <div id="spatialSelActions" class="edit-sel-actions">
              <button type="button" id="editRotLeft" class="edit-act-btn" title="逆时针旋转 45°">↺ -45°</button>
              <button type="button" id="editRotRight" class="edit-act-btn" title="顺时针旋转 45°">↻ +45°</button>
              <button type="button" id="editDeleteItem" class="edit-act-btn is-danger">删除</button>
            </div>
          </div>
        </section>
        <section id="editWallBody" class="panel-block edit-body" hidden>
          <div id="editWallList" class="edit-wall-list"></div>
          <button type="button" id="editDeleteWall" class="edit-act-btn is-danger" hidden>删除选中墙体</button>
        </section>
        <section id="editPlaceBody" class="panel-block edit-body" hidden>
          <div id="spatialLibPop" class="edit-lib-grid"></div>
        </section>
      </aside>

      <!-- Floating Guest Pass & Free-Choice Request Dock (Shown Below Main Panel in Guest Mode) -->
      <aside id="guestBanner" class="guest-dock glass" aria-label="访客通行与申请" hidden></aside>

      <!-- Bottom-Right Notification Dock (Pushes Right Panel Smoothly Upward When Active) -->
      <div id="notifDock" class="notif-dock" aria-live="polite">
        <div class="notif-dock-inner">
          <div id="takeoverBar" class="os-notif-banner glass" role="status"></div>
        </div>
      </div>
    </div>
  </div>
</main>

<!-- Unified Home Management Studio (Accessible to All Family Members) -->
<dialog id="manageModal" class="manage-modal">
  <div class="manage-shell">
    <aside class="manage-rail">
      <div class="manage-brand">
        <h2>家庭管理</h2>
      </div>
      <nav id="manageNav" class="manage-nav" aria-label="家庭管理分区">
        <button type="button" data-tab="assets" aria-pressed="true">设备</button>
        <button type="button" data-tab="pair" aria-pressed="false">添加设备</button>
        <button type="button" data-tab="scenes" aria-pressed="false">场景</button>
        <button type="button" data-tab="automations" aria-pressed="false">自动化</button>
        <button type="button" data-tab="energy" aria-pressed="false">用电</button>
        <button type="button" data-tab="rooms" aria-pressed="false">房间</button>
        <button type="button" data-tab="members" aria-pressed="false">成员</button>
        <button type="button" data-tab="guest" aria-pressed="false">访客</button>
        <button type="button" data-tab="llm" aria-pressed="false">AI 模型</button>
        <button type="button" data-tab="logs" aria-pressed="false">操作日志</button>
      </nav>
    </aside>
    <section class="manage-main">
      <div id="manageStage" class="manage-stage">
        <div class="manage-toolbar">
          <div class="manage-heading"></div>
          <button type="button" class="close-circle manage-close" data-close="manageModal" aria-label="关闭"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
        </div>
        <div class="manage-scroll"></div>
      </div>
    </section>
  </div>
</dialog>
<div id="stageToast" class="stage-toast" role="status" hidden></div>
</template>
