// The first import of preview.tsx: the backend is mocked before any module of the app can call it.
import { resetIpc } from "./ipc";

resetIpc();
