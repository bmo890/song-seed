import { useWindowDimensions, type ModalProps } from "react-native";

/** The app stands upright; only the Table also lies on its side (2026-12-30). On iPhone a
 *  modal decides for itself which way the screen may be held and asks for upright unless
 *  told otherwise, so one opened over a page lying on its side stays with that page. */
export function useModalOrientations(): ModalProps["supportedOrientations"] {
  const { width, height } = useWindowDimensions();
  return width > height ? LYING : undefined;
}

const LYING: ModalProps["supportedOrientations"] = ["landscape"];
