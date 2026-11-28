import { Compass } from "lucide-react";
import { ButtonLink } from "../components/ui/Button";
import { EmptyState } from "../components/ui/Feedback";
import { Page } from "../components/ui/Layout";

export default function NotFound() {
	return (
		<Page title="Page not found">
			<h1 tabIndex={-1} data-page-heading className="sr-only">
				Page not found
			</h1>
			<EmptyState icon={<Compass />} title="This page wandered off" action={<ButtonLink to="/">Back to overview</ButtonLink>}>
				The link may be broken, or the page may have moved.
			</EmptyState>
		</Page>
	);
}
