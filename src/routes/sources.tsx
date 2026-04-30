import { createFileRoute } from "@tanstack/react-router";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import SourcesPage from "@/pages/SourcesPage";

export const Route = createFileRoute("/sources")({
  component: () => (
    <ProtectedRoute>
      <SourcesPage />
    </ProtectedRoute>
  ),
});
