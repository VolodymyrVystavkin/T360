export type LoadingVariant =
  'assembly' | 'wireframe' | 'sketch' | 'modeling' | 'analysis' | 'inline';

export interface LoadingPresentation {
  message: string;
  variant: LoadingVariant;
  progress?: number | null;
  blocking?: boolean;
  cancel?: () => void;
  cancelLabel?: string;
}
