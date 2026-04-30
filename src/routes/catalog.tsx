import { createFileRoute } from "@tanstack/react-router";
import CatalogPage from "@/pages/CatalogPage";
import { ProtectedRoute } from "@/components/ProtectedRoute";

export const Route = createFileRoute("/catalog")({
  component: () => (
    <ProtectedRoute>
      <CatalogPage />
    </ProtectedRoute>
  ),
});
