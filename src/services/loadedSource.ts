/** The file the main player holds now. A replaced mix is trashed a minute after a new one is
 *  made; while it is still the one loaded, it has to stay. */
let loadedUri: string | null = null;
export const setLoadedSource = (uri: string | null) => {
  loadedUri = uri;
};
export const isLoadedSource = (uri: string) => uri === loadedUri;
