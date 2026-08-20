export const environment = {
  production: false,
  /**
   * آدرس کامل سرور سیگنالینگ برای محیط پروداکشن.
   * در Vercel، این مقدار را در environment.prod.ts تنظیم کنید.
   */
  signalingUrl: '',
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
