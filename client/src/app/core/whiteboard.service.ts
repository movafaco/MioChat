import { Injectable, inject } from '@angular/core';
import { Subject } from 'rxjs';
import { PeerService } from './peer.service';
import { WbAction } from '../models/models';

@Injectable({ providedIn: 'root' })
export class WhiteboardService {
  private readonly peer = inject(PeerService);
  private readonly actionsSubject = new Subject<WbAction>();
  readonly actions$ = this.actionsSubject.asObservable();

  constructor() {
    this.peer.messages$.subscribe(({ msg }) => {
      if (msg.kind === 'wb') this.actionsSubject.next(msg.action);
    });
  }

  send(action: WbAction) {
    this.peer.broadcast({ kind: 'wb', action });
  }
}
