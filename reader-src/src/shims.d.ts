declare module "epubjs" {
  const ePub: (input?: unknown, options?: Record<string, unknown>) => any;
  export default ePub;
}

declare module "../vendor/foliate-js/view.js" {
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
  export const View: { new (): FoliateViewElement };
  export const makeBook: (file: File | Blob | string) => Promise<any>;
}
