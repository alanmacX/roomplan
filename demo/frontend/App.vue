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
        <div id="stageToast" class="stage-toast" role="status" hidden></div>
      </div>

      <!-- Top-Left Viewport & Time-of-Day Pills -->
      <div class="stage-top-left">
        <div class="view-tools glass" role="toolbar" aria-label="视角">
          <div class="view-switch" role="group" aria-label="维度">
            <button id="orbitView" type="button" aria-pressed="true">3D</button>
            <button id="topView" type="button" aria-pressed="false">2D</button>
          </div>
        </div>
        <div class="time-weather-wrap">
          <button type="button" class="weather-pill glass" id="weatherPillBtn" aria-expanded="false">
            <span id="clockText">15:30</span>
            <span class="wp-sep">·</span>
            <span id="weatherText">多云 24°</span>
          </button>
          <div id="timeWeatherPop" class="tw-pop glass" hidden>
            <div class="tw-row">
              <strong id="twClockBig">15:30</strong>
              <span id="twMeta" class="tw-meta">室内 16.2° · 湿度 61% · PM2.5 36</span>
            </div>
            <input id="twHourRange" class="tw-slider" type="range" min="0" max="23.9" step="0.1" value="15.5" aria-label="24 小时时间轴">
            <div class="tw-marks"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
            <div class="tw-pills" id="twWeatherBtns">
              <button type="button" data-w="晴">晴</button>
              <button type="button" data-w="多云">多云</button>
              <button type="button" data-w="雨">雨</button>
              <button type="button" data-w="雾霾">雾霾</button>
            </div>
            <div class="tw-foot">
              <button type="button" id="twLiveBtn">跟随实时</button>
              <button type="button" id="twSyncWeatherBtn">同步实时天气</button>
            </div>
          </div>
        </div>
        <button type="button" class="watch-comp glass" id="indoorTempComp" aria-label="室内温度" title="室内温度">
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
        <button type="button" class="watch-comp glass" id="indoorHumComp" aria-label="室内湿度" title="室内湿度">
          <svg viewBox="0 0 40 40" aria-hidden="true">
            <path class="watch-track" d="M 7.74 30.28 A 16 16 0 1 1 32.26 30.28"/>
            <path id="indoorHumArc" class="watch-hum-arc" d="M 7.74 30.28 A 16 16 0 1 1 32.26 30.28" stroke-dasharray="72.61" stroke-dashoffset="28.32"/>
          </svg>
          <span id="indoorHumVal" class="watch-comp-val">61%</span>
          <span class="watch-comp-lbl">湿度</span>
        </button>
      </div>

      <!-- Bottom-Center Floating Assistant Island -->
      <div class="assistant-island">
        <div id="replyBubble" class="siri-card glass" hidden></div>
        <form id="butlerForm" class="ask-bar glass">
          <input id="butlerInput" type="text" placeholder="你好！" autocomplete="off">
          <button type="submit" class="ask-send-btn" aria-label="发送">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
          </button>
        </form>
        <input type="file" id="camUploadInput" accept="image/*" hidden>
      </div>
    </section>

    <!-- Right Rail: Horizontal Inline Avatar + Floating Apple Home Control + Notification Dock -->
    <div class="right-rail">
      <div id="userHeroDock" class="user-hero-dock" hidden>
        <div id="userHeroPeers" class="user-hero-peers" role="listbox" aria-label="家庭成员"></div>
        <div id="userHeroStrip" class="user-hero-strip" role="group" aria-label="切换家庭成员">
          <button id="activeUserBtn" type="button" class="user-hero-btn" aria-haspopup="listbox" aria-expanded="false"></button>
        </div>
      </div>
      <aside class="details glass" aria-label="家庭控制">
        <header class="panel-top">
          <button id="homeMenuBtn" type="button" class="home-picker" aria-haspopup="listbox" aria-expanded="false">
            <span id="homeTitleText">我的家</span>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
          </button>
          <div class="panel-top-right">
            <button id="manageBtn" type="button" class="manage-entry-btn">家庭管理</button>
            <button id="moreMenuBtn" type="button" class="more-btn" aria-label="更多选项" aria-haspopup="listbox" aria-expanded="false">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
            </button>
          </div>
        </header>

        <!-- Guest Welcome Strip (Shown Only in Guest Mode) -->
        <div id="guestBanner" class="guest-banner" hidden></div>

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
        </section>
      </aside>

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
        <button type="button" data-tab="pair" aria-pressed="false">添加配件</button>
        <button type="button" data-tab="scenes" aria-pressed="false">场景</button>
        <button type="button" data-tab="automations" aria-pressed="false">自动化</button>
        <button type="button" data-tab="energy" aria-pressed="false">用电</button>
        <button type="button" data-tab="rooms" aria-pressed="false">房间</button>
        <button type="button" data-tab="members" aria-pressed="false">成员</button>
        <button type="button" data-tab="guest" aria-pressed="false">访客</button>
        <button type="button" data-tab="logs" aria-pressed="false">操作日志</button>
      </nav>
    </aside>
    <section class="manage-main">
      <div id="manageStage" class="manage-stage">
        <div class="manage-toolbar">
          <div class="manage-heading"></div>
          <button type="button" class="close-circle manage-close" data-close="manageModal" aria-label="关闭">✕</button>
        </div>
        <div class="manage-scroll"></div>
      </div>
    </section>
  </div>
</dialog>
</template>
