import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { environment } from '../../environments/environment';
import { ThemeService } from '../core/theme.service';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './home.component.html',
  styleUrl: './home.component.css',
})
export class HomeComponent {
  private readonly router = inject(Router);
  readonly theme = inject(ThemeService);

  name = localStorage.getItem('rtc-name') ?? '';
  room = localStorage.getItem('rtc-room') ?? '';
  serverUrl = localStorage.getItem('rtc-server') ?? '';

  constructor() {
    const q = new URLSearchParams(location.search);
    if (q.get('room')) this.room = q.get('room')!;
    if (q.get('server')) this.serverUrl = q.get('server')!;
    if (q.get('name')) this.name = q.get('name')!;

    if (environment.signalingUrl) {
      this.serverUrl = this.serverUrl || environment.signalingUrl;
    } else {
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      this.serverUrl = this.serverUrl || `${scheme}://${location.hostname}:8080`;
    }
  }

  join() {
    if (!this.name.trim() || !this.room.trim()) return;
    localStorage.setItem('rtc-name', this.name.trim());
    localStorage.setItem('rtc-room', this.room.trim());
    localStorage.setItem('rtc-server', this.serverUrl.trim());
    this.router.navigate(['/room'], {
      queryParams: { name: this.name.trim(), room: this.room.trim(), server: this.serverUrl.trim() },
    });
  }
}
