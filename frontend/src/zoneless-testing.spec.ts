import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

// The specs schedule change detection the way the application does. zone.js is loaded in the
// test bundle only because `fakeAsync` patches timers and promises through it; Angular warns
// about that combination whenever the zoneless providers are created, so they are created once
// with the warning muted.
const zonelessProviders = (() => {
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    return provideZonelessChangeDetection();
  } finally {
    console.warn = warn;
  }
})();

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [zonelessProviders] });
});
