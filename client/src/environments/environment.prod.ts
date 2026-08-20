export const environment = {
  production: true,
  /**
   * آدرس سرور سیگنالینگ Cloudflare Worker:
   * wss://simplertc-signaling.movafaco-rtc.workers.dev
   */
  signalingUrl: 'wss://simplertc-signaling.movafaco-rtc.workers.dev',
  /**
   * سرور TURN برای عبور از NAT/فیلترینگ.
   * برای سرویس رایگان مثل OpenRelay خالی بگذارید (ضعیف‌تر) یا یک coturn شخصی ست کنید.
   */
  turn: {
    urls: '',
    username: '',
    credential: '',
  },
};
