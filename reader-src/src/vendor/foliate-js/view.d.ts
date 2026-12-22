export interface FoliateViewElement extends HTMLElement {
  book?: any;
  renderer?: any;
  isFixedLayout?: boolean;
  lastLocation?: any;
  open(book: File | Blob | string | any): Promise<void>;
  close(): void;
  init(options?: { lastLocation?: any; showTextStart?: boolean }): Promise<void>;
  goTo(target: any): Promise<any>;
  goToFraction(frac: number): Promise<void>;
  prev(distance?: number): Promise<void>;
  next(distance?: number): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
}
export class View extends HTMLElement implements FoliateViewElement {
  book?: any;
  renderer?: any;
  isFixedLayout?: boolean;
  lastLocation?: any;
  open(book: File | Blob | string | any): Promise<void>;
  close(): void;
  init(options?: { lastLocation?: any; showTextStart?: boolean }): Promise<void>;
  goTo(target: any): Promise<any>;
  goToFraction(frac: number): Promise<void>;
  prev(distance?: number): Promise<void>;
  next(distance?: number): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
}
export function makeBook(file: File | Blob | string): Promise<any>;
