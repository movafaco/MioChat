import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

export type ThemeMode = 'dark' | 'light';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly themeSubject = new BehaviorSubject<ThemeMode>(
    (localStorage.getItem('rtc-theme') as ThemeMode) || 'dark'
  );
  private readonly accentSubject = new BehaviorSubject<string>(
    localStorage.getItem('rtc-accent') || '#e94560'
  );

  readonly theme$ = this.themeSubject.asObservable();
  readonly accent$ = this.accentSubject.asObservable();

  constructor() {
    this.apply();
  }

  get theme() {
    return this.themeSubject.value;
  }

  get accent() {
    return this.accentSubject.value;
  }

  setTheme(mode: ThemeMode) {
    localStorage.setItem('rtc-theme', mode);
    this.themeSubject.next(mode);
    this.apply();
  }

  toggle() {
    this.setTheme(this.theme === 'dark' ? 'light' : 'dark');
  }

  setAccent(color: string) {
    localStorage.setItem('rtc-accent', color);
    this.accentSubject.next(color);
    this.apply();
  }

  private apply() {
    const root = document.documentElement;
    root.setAttribute('data-theme', this.theme);
    root.style.setProperty('--accent', this.accent);
    root.style.setProperty('--accent-soft', this.accent + '33');
    root.style.setProperty('--accent-glow', this.accent + '66');
  }
}
