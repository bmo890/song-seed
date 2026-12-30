import React from "react";
import { useTranslation } from "react-i18next";
import { QuickNameModal } from "../../modals/QuickNameModal";
import { SaveDestinationPickerSheet } from "../../modals/SaveDestinationPickerSheet";
import { useStore } from "../../../state/useStore";
import { appActions } from "../../../state/actions";
import {
  buildSaveDestinations,
  resolveSaveDestinationLabel,
  type SaveDestination,
} from "../../../domain/collectionManagement";
import { writableWorkspaces } from "../../../domain/workspaceVisibility";
import { recorderLyricsName } from "../../../domain/recorderLyrics";

/**
 * "New sketch" from a Lyric Pad page (founder, 2026-11-30): the same name sheet a
 * recording saves through, its name filled in from the page and its Save to row
 * pointing at the default home, both changeable before the sketch is made.
 */
export function NewSketchSheet({
  noteId,
  onClose,
  onCreated,
}: {
  noteId: string | null;
  onClose: () => void;
  onCreated: (ideaId: string) => void;
}) {
  const { t } = useTranslation();
  const workspaces = useStore((s) => s.workspaces);
  const note = useStore((s) => (noteId ? s.notes.find((candidate) => candidate.id === noteId) ?? null : null));
  const [draft, setDraft] = React.useState("");
  const [destination, setDestination] = React.useState<{ workspaceId: string; collectionId: string } | null>(null);
  const [pickerVisible, setPickerVisible] = React.useState(false);

  React.useEffect(() => {
    if (!noteId) return;
    setDraft("");
    setPickerVisible(false);
    setDestination(appActions.resolveNewWorkCollection());
  }, [noteId]);

  const suggested = note
    ? recorderLyricsName({ kind: "page", noteId: note.id, title: note.title, baseText: note.body, text: note.body })
    : "";
  const label = destination
    ? resolveSaveDestinationLabel(workspaces, destination.workspaceId, destination.collectionId)
    : null;
  const destinations = React.useMemo(
    () => buildSaveDestinations(writableWorkspaces(workspaces), destination?.workspaceId ?? null),
    [workspaces, destination?.workspaceId]
  );

  const save = () => {
    if (!noteId || !destination) return;
    const ideaId = appActions.createSketchFromPage(noteId, {
      title: draft.trim() || suggested,
      workspaceId: destination.workspaceId,
      collectionId: destination.collectionId,
    });
    onClose();
    if (ideaId) onCreated(ideaId);
  };

  return (
    <QuickNameModal
      visible={!!noteId}
      title={t("notepad.newSketch")}
      draftValue={draft}
      placeholderValue={suggested}
      onChangeDraft={setDraft}
      onCancel={onClose}
      onSave={save}
      saveDisabled={!destination}
      destinationWorkspaceTitle={label?.workspaceTitle}
      destinationCollectionLabel={label?.collectionLabel}
      destinationCollectionId={label?.collectionLabel ? destination?.collectionId : undefined}
      destinationWorkspaceColor={label?.workspaceColor}
      destinationWorkspaceAvatarKey={label?.workspaceAvatarKey}
      onPressDestination={() => setPickerVisible(true)}
    >
      {/* Hosted inside the name sheet: iOS cannot stack a second Modal over it. */}
      <SaveDestinationPickerSheet
        visible={pickerVisible}
        destinations={destinations}
        selectedCollectionId={destination?.collectionId ?? null}
        originCollectionId={null}
        onClose={() => setPickerVisible(false)}
        onSelect={(next: SaveDestination) => {
          setDestination({ workspaceId: next.workspaceId, collectionId: next.collectionId });
          setPickerVisible(false);
        }}
      />
    </QuickNameModal>
  );
}
