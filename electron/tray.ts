import { Menu, Tray, nativeImage } from 'electron';
import type { WeatherMode } from './settings.js';
import { TRAY_COLOR_1X, TRAY_COLOR_2X, TRAY_TEMPLATE_1X, TRAY_TEMPLATE_2X } from './trayIcon.js';

interface TrayActions {
  showOverlay: boolean;
  mode: WeatherMode;
  rainEnabled: boolean;
  fogEnabled: boolean;
  debugMode: boolean;
  lightningEnabled: boolean;
  coverFullScreen: boolean;
  lowPowerMode: boolean;
  autoLowPower: boolean;
  displayMode: 'primary' | 'all';
  accessibilityTrusted: boolean;
  toggleOverlay: () => void;
  setMode: (mode: WeatherMode) => void;
  toggleRain: () => void;
  toggleFog: () => void;
  toggleDebug: () => void;
  toggleLightning: () => void;
  toggleCoverFullScreen: () => void;
  toggleLowPowerMode: () => void;
  toggleAutoLowPower: () => void;
  setIntensity: (intensity: 'mist' | 'rain' | 'downpour' | 'frosted') => void;
  setDisplayMode: (mode: 'primary' | 'all') => void;
  requestAccessibility: () => void;
  openDemo: () => void;
  checkForUpdates: () => void;
  quit: () => void;
}

const SCENES: Array<{ id: WeatherMode; label: string }> = [
  { id: 'cozy-rain', label: 'Cozy Rain' },
  { id: 'storm-lock-in', label: 'Storm Lock-in' },
  { id: 'night-drive', label: 'Night Drive' },
  { id: 'greyglass', label: 'Greyglass' },
  { id: 'winterglass', label: 'Winterglass' },
];

function createIcon() {
  const isMac = process.platform === 'darwin';
  const image = nativeImage.createFromBuffer(Buffer.from(isMac ? TRAY_TEMPLATE_1X : TRAY_COLOR_1X, 'base64'));
  image.addRepresentation({ scaleFactor: 2, buffer: Buffer.from(isMac ? TRAY_TEMPLATE_2X : TRAY_COLOR_2X, 'base64') });
  image.setTemplateImage(isMac);
  return image;
}

export function createRainpaneTray(getActions: () => TrayActions) {
  const tray = new Tray(createIcon());
  tray.setToolTip('Rainpane');

  const refresh = () => {
    const actions = getActions();
    const menu = Menu.buildFromTemplate([
      {
        label: actions.showOverlay ? 'Hide Rainpane' : 'Show Rainpane',
        accelerator: 'CmdOrCtrl+Alt+R',
        click: actions.toggleOverlay,
      },
      { type: 'separator' },
      {
        label: 'Scene',
        submenu: SCENES.map((scene) => ({
          label: scene.label,
          type: 'radio' as const,
          checked: actions.mode === scene.id,
          click: () => actions.setMode(scene.id),
        })),
      },
      {
        label: 'Rain',
        type: 'checkbox',
        checked: actions.rainEnabled,
        click: actions.toggleRain,
      },
      {
        label: 'Fog',
        type: 'checkbox',
        checked: actions.fogEnabled,
        accelerator: 'CmdOrCtrl+Alt+F',
        click: actions.toggleFog,
      },
      {
        label: 'Debug Mask',
        type: 'checkbox',
        checked: actions.debugMode,
        click: actions.toggleDebug,
      },
      {
        label: 'Lightning',
        type: 'checkbox',
        checked: actions.lightningEnabled,
        click: actions.toggleLightning,
      },
      {
        label: 'Cover Full Screen',
        type: 'checkbox',
        checked: actions.coverFullScreen,
        click: actions.toggleCoverFullScreen,
      },
      {
        label: 'Low Power Mode',
        type: 'checkbox',
        checked: actions.lowPowerMode,
        click: actions.toggleLowPowerMode,
      },
      {
        label: 'Auto Low Power on Battery',
        type: 'checkbox',
        checked: actions.autoLowPower,
        click: actions.toggleAutoLowPower,
      },
      {
        label: 'Intensity',
        submenu: [
          {
            label: 'Mist',
            click: () => actions.setIntensity('mist'),
          },
          {
            label: 'Rain',
            click: () => actions.setIntensity('rain'),
          },
          {
            label: 'Downpour',
            click: () => actions.setIntensity('downpour'),
          },
          {
            label: 'Frosted',
            click: () => actions.setIntensity('frosted'),
          },
        ],
      },
      {
        label: 'Displays',
        submenu: [
          {
            label: 'Primary Display',
            type: 'radio',
            checked: actions.displayMode === 'primary',
            click: () => actions.setDisplayMode('primary'),
          },
          {
            label: 'All Displays',
            type: 'radio',
            checked: actions.displayMode === 'all',
            click: () => actions.setDisplayMode('all'),
          },
        ],
      },
      { type: 'separator' },
      {
        label: 'Open Settings / Demo',
        accelerator: 'CmdOrCtrl+Alt+S',
        click: actions.openDemo,
      },
      {
        label: 'Check for Updates...',
        click: actions.checkForUpdates,
      },
      ...(process.platform === 'darwin'
        ? ([
            { type: 'separator' },
            {
              label: actions.accessibilityTrusted ? 'Accessibility Permission Granted' : 'Request Accessibility Permission',
              enabled: !actions.accessibilityTrusted,
              click: actions.requestAccessibility,
            },
            {
              label: 'Open macOS Accessibility Settings',
              click: actions.requestAccessibility,
            },
          ] satisfies Electron.MenuItemConstructorOptions[])
        : []),
      { type: 'separator' },
      {
        label: 'Quit',
        click: actions.quit,
      },
    ]);

    tray.setContextMenu(menu);
  };

  tray.on('click', () => {
    getActions().openDemo();
  });

  refresh();
  return { tray, refresh };
}
