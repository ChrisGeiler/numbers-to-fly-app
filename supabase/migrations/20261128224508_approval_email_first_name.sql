-- Update future approval emails; already queued payloads stay immutable for delivery retries.
create or replace function league_private.approval_welcome_email(competitor_name text, recipient text, sender text)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'from',sender,'to',jsonb_build_array(recipient),
    'reply_to','flywithcruza@gmail.com',
    'subject','You’re approved — welcome to Oz League!',
    'text',concat(
      'Hi ',coalesce(substring(competitor_name from '[^[:space:]]+'),'there'),',',E'\n\n',
      'You’re in! Your Oz League registration has been approved.',E'\n\n',
      'Your local drop zone. A nationwide competition. It’s time to put your flying on the scoreboard!',E'\n\n',
      'Ready for your first round?',E'\n',
      '1. Sign in with the same account you used to register.',E'\n',
      '2. Choose an open round and your task: Speed, Time or Distance.',E'\n',
      '3. Upload your original FlySight CSV from a jump made within the round dates.',E'\n',
      '4. Submit your track for review. Once approved, your result joins the round scoreboard.',E'\n\n',
      'Speed and distance are wind-corrected to help you compare flights across locations. Time is your measured result.',E'\n\n',
      'Upload your first track:',E'\n',
      'https://numbers.flywithcruza.com/ozleague/#enter',E'\n\n',
      'Want help taking your next flight further?',E'\n',
      'I''m offering discounted remote coaching to help build the next generation of Performance Flyers in Australia. For $20 we''ll do a video call to go over your track and work out how to make improvements. Select the remote coaching option when submitting your jump for individual feedback on your flight, performance and next training focus.',E'\n',
      'Coaching is optional, arranged separately and does not affect judging.',E'\n\n',
      'Have a question? Reply to this email and I’ll help you get started.',E'\n\n',
      'See you on the scoreboard!',E'\n',
      'Chris Geiler',E'\n','Oz League'
    )
  );
$$;
revoke all on function league_private.approval_welcome_email(text,text,text) from public,anon,authenticated,service_role;
