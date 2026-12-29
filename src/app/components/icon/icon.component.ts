import { Component, input, numberAttribute } from '@angular/core';

const calendar = 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 2v4m8-4v4M3 10h18';
const circle = 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z';
const paths = {
  calendar,
  work: calendar + 'M8 16l3 3 5-6',
  rest: calendar + 'M8 16h8',
  holiday: calendar + 'M7 14h4v4H7zM15 14h2m-2 4h2',
  check: circle + 'M7 12l3 3 7-7',
  clock: circle + 'M12 6v6l4 2',
  alert: circle + 'M12 7v6',
  info: circle + 'M11 12h1v5h1',
  warning: 'M10.3 4a2 2 0 0 1 3.4 0l8.4 14a2 2 0 0 1-1.7 3h-17a2 2 0 0 1-1.7-3zM12 9v4',
  staff: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM22 21v-2a4 4 0 0 0-3-3.87M17 3.13a4 4 0 0 1 0 7.75',
  leave: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8m-8 4h6',
  swap: 'M3 7h18l-4-4M21 17H3l4 4',
  publish: 'M3 9h5l12-5v15L8 14H3zM8 9v5m-3 0 2 6h4l-2-5',
  unit: 'M3 9l9-7 9 7v12H3zM9 21v-8h6v8',
  pulse: 'M22 12h-4l-3 9L9 3l-3 9H2',
  moon: 'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z',
  shield: 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11ZM8 12l3 3 5-6',
  chart: 'M6 20v-6m6 6V4m6 16V10',
  overview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  settings: 'M9 5l1-3h4l1 3 3 1 3-.5 2 4-2.5 2v2l2 2-2 3.5-3-.5-2.5 1-1 3h-4l-1-3-2.5-1-3 .5-2-3.5 2-2v-2L1 9.5l2-4L6 6zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
  lock: 'M4 11h16v10H4zM7 11V7a5 5 0 0 1 10 0v4',
  logout: 'M10 3H4v18h6M9 12h12m-5-5 5 5-5 5',
  reset: 'M3 4v6h6M3 10a9 9 0 1 1 1 7',
  start: 'M6 3l14 9-14 9z',
  download: 'M3 16v5h18v-5M12 3v12m-5-5 5 5 5-5',
  star: 'M12 2l3 6.5 7 1-5 5 1 7-6-3.3-6 3.3 1-7-5-5 7-1z',
  pin: 'M15 3l6 6-3 1-4 5-1 5-9-9 5-1 5-4zM8 16l-6 6',
  previous: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M6 18 18 6',
  plus: 'M5 12h14M12 5v14',
  menu: 'M3 5h18M3 12h18M3 19h18',
  manual: 'M12 4v16M5 8l14 8M5 16l14-8',
} as const;

@Component({
  selector: 'app-icon',
  host: { 'aria-hidden': 'true' },
  styles: [':host{display:inline-flex;vertical-align:middle;flex:none;line-height:0}'],
  template: `
    <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24"
         fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
         stroke-linejoin="round" focusable="false">
      <path [attr.d]="paths[name()]"/>
      @if (name() === 'info' || name() === 'alert' || name() === 'warning') {
        <circle cx="12" [attr.cy]="name() === 'info' ? 8 : 17" r="1.2" fill="currentColor" stroke="none"/>
      }
    </svg>
  `,
})
export class IconComponent {
  readonly name = input.required<keyof typeof paths>();
  readonly size = input(16, { transform: numberAttribute });
  protected readonly paths = paths;
}
