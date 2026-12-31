import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.rivl.app',
  appName: 'RIVL',
  webDir: 'dist',
  bundledWebRuntime: false,
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      backgroundColor: '#0b0d0e',
      showSpinner: false
    },
    SystemBars: {
      insetsHandling: 'css',
      hidden: false,
      animation: 'NONE',
      style: 'DARK',
      backgroundColor: '#0b0d0e'
    }
  }
};

export default config;
