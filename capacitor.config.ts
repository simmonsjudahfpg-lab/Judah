import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.rivl.app',
  appName: 'RIVL',
  webDir: 'dist',
  bundledWebRuntime: false,
  // Deep-black window background so the status/navigation bar areas match
  // the app instead of flashing white on the Galaxy A55.
  backgroundColor: '#0b0d0e',
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      backgroundColor: '#0b0d0e',
      showSpinner: false
    },
    // Capacitor 8 SystemBars (Android): 'css' injects --safe-area-inset-*
    // variables and, with viewport-fit=cover in web/index.html, lets the
    // WebView report env(safe-area-inset-*) on modern WebViews. styles.css
    // combines both with max() so insets are never double-counted.
    // style 'DARK' = dark bars with light icons/text.
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
      hidden: false,
      style: 'DARK'
    }
  }
};

export default config;
