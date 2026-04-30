import { createFileRoute } from "@tanstack/react-router";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import SyncPage from "@/pages/SyncPage";

export const Route = createFileRoute("/sync")({
  component: () => (
    <ProtectedRoute>
      <SyncPage />
    </ProtectedRoute>
  ),
});
