import { createFileRoute } from "@tanstack/react-router";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import ImportPage from "@/pages/ImportPage";

export const Route = createFileRoute("/import")({
  component: () => (
    <ProtectedRoute>
      <ImportPage />
    </ProtectedRoute>
  ),
});
