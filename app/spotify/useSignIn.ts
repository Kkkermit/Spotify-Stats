import { useCallback } from "react";
import { useNavigate } from "react-router";
import { beginLogin, clientId } from "./auth";

/**
 * One sign-in action for every "Connect / Use my Spotify" button: send people to the setup
 * guide if there's no Client ID yet, otherwise start sign-in and land on the overview.
 */
export function useSignIn(): () => void {
	const navigate = useNavigate();
	return useCallback(() => {
		if (!clientId()) {
			navigate("/setup");
			return;
		}
		beginLogin()
			.then(() => navigate("/", { replace: true }))
			// Failures are shown from useAuth().error.
			.catch(() => undefined);
	}, [navigate]);
}
